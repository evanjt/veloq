//! The fetch-and-store runner: downloads a batch of tracks, stores and indexes each.

use crate::ffi::{ActivitySportMapping, FetchAndStoreResult};
use crate::init_logging;
use crate::net::Source;
use crate::net::sync::TIME_STREAM_CONCURRENCY;
use crate::net::tracks::fetcher::{ActivityFetcher, ActivityMapResult};
use crate::net::tracks::queue;
use crate::observer::Announcement;
use crate::poison::Recover;
use log::info;
use std::time::Instant;
use tracematch::GpsPoint;

pub(crate) async fn park_track_auth_failure(
    result: &ActivityMapResult,
    session: &impl crate::net::Source,
) {
    if result.error.as_deref() == Some(crate::net::tracks::attempts::UNAUTHORIZED_ERROR) {
        crate::net::sync::park_auth_expired(session).await;
    }
}

/// Stored points for one fetched track.
///
/// `elevations` shares the index space of `latlngs`, so each coordinate reads
/// its own elevation and a coordinate rejected by the validity filter takes its
/// elevation with it instead of shifting the rest. A missing or non-finite
/// elevation leaves the point without one, never at zero.
pub(crate) fn track_points(
    latlngs: &[[f64; 2]],
    elevations: Option<&[Option<f64>]>,
) -> Vec<GpsPoint> {
    zip_points(latlngs, |i| {
        elevations.and_then(|e| e.get(i).copied().flatten())
    })
}

/// Stored points for a parsed stream answer, whose altitude shares the index
/// space of its coordinates.
pub(crate) fn parsed_points(latlngs: &[[f64; 2]], altitude: &[f64]) -> Vec<GpsPoint> {
    zip_points(latlngs, |i| altitude.get(i).copied())
}

fn zip_points(latlngs: &[[f64; 2]], elevation_at: impl Fn(usize) -> Option<f64>) -> Vec<GpsPoint> {
    latlngs
        .iter()
        .enumerate()
        .filter_map(|(i, p)| {
            let lat = p[0];
            let lng = p[1];
            if !crate::net::types::is_storable(lat, lng) {
                return None;
            }
            Some(match elevation_at(i).filter(|e| e.is_finite()) {
                Some(ele) => GpsPoint::with_elevation(lat, lng, ele),
                None => GpsPoint::new(lat, lng),
            })
        })
        .collect()
}

/// Provenance for a stored track. It follows the points the engine keeps, not
/// the series the response offered, so a track left flat by an unusable
/// altitude series reads as unavailable rather than fetched.
pub(crate) fn elevation_state_of(points: &[GpsPoint]) -> u8 {
    if points.iter().any(|p| p.elevation.is_some()) {
        crate::persistence::ELEVATION_STATE_FETCHED
    } else {
        crate::persistence::ELEVATION_STATE_UNAVAILABLE
    }
}

/// Why a fetched activity cannot be ingested, when it cannot.
///
/// Named rather than collapsed into a bool, because a caller woken by a push
/// has one activity and one chance to say something about it: "the server
/// refused" and "this ride has no GPS" want different notifications, and
/// today's batch path discards both by skipping the row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TrackRefusal {
    /// The fetch itself failed. Carries what the transport said.
    Fetch(String),
    /// The response carried no `latlng` series at all: an indoor ride, a
    /// manual entry, a session recorded without GPS.
    NoTrack,
    /// There is a series and it is too short to be a line. Two points is the
    /// floor everything downstream assumes.
    TooShort,
}

/// The points a fetched activity can be stored as, or why it cannot.
///
/// Pure, so the decision the batch path makes inline at three separate `if`s
/// can be tested without a network, an engine or a runtime, and so the single
/// and batch paths cannot drift on what counts as a usable track.
pub(crate) fn usable_track(result: &ActivityMapResult) -> Result<Vec<GpsPoint>, TrackRefusal> {
    if !result.success {
        return Err(TrackRefusal::Fetch(
            result
                .error
                .clone()
                .unwrap_or_else(|| "unknown".to_string()),
        ));
    }
    let Some(latlngs) = result.latlngs.as_deref() else {
        return Err(TrackRefusal::NoTrack);
    };
    if latlngs.len() < 2 {
        return Err(TrackRefusal::TooShort);
    }
    let coords = track_points(latlngs, result.elevations.as_deref());
    // A series long enough to be a line can still filter down to nothing:
    // `is_storable` drops a non-finite point and one outside the world.
    if coords.len() < 2 {
        return Err(TrackRefusal::TooShort);
    }
    Ok(coords)
}

/// Whether a refusal is a download that failed, or an activity with no track
/// to download.
///
/// Only the first is retried and reported. An indoor session, or a walk too
/// short to be a line, answers the same way on every run, and a notice that
/// says it "didn't download" and that the next refresh will try again is
/// wrong on both counts: it came back every launch for one thirteen-second
/// walk.
pub(crate) fn counts_as_failure(refusal: &TrackRefusal) -> bool {
    matches!(refusal, TrackRefusal::Fetch(_))
}

/// The refusal the engine records, when it is a final answer. A failed fetch
/// says nothing about the activity and is never recorded, so it stays a
/// candidate.
pub(crate) fn final_refusal(
    refusal: &TrackRefusal,
) -> Option<crate::persistence::TrackRefusalKind> {
    match refusal {
        TrackRefusal::Fetch(_) => None,
        TrackRefusal::NoTrack => Some(crate::persistence::TrackRefusalKind::NoTrack),
        TrackRefusal::TooShort => Some(crate::persistence::TrackRefusalKind::TooShort),
    }
}

/// Store one downloaded track, attach it to the catalogue, then announce it.
///
/// Returns whether the track landed, how many portions attached and the engine
/// install that stored it. `None` means the run's install has closed.
/// The announcement follows the engine lock:
/// the binding blocks this thread until JavaScript answers, and a listener
/// reading the engine under the write lock would deadlock.
pub(crate) fn store_downloaded_track(
    install: u64,
    activity_id: &str,
    coords: Vec<GpsPoint>,
    series: crate::persistence::ElevationSeries,
    sport: String,
    streams: &[crate::net::types::StreamDto],
    times: &[u32],
) -> Option<(bool, u32, u64)> {
    store_track(
        install,
        activity_id,
        coords,
        series,
        sport,
        streams,
        times,
        true,
    )
}

/// `store_downloaded_track` with the attach optional. A caller that indexes
/// the activity straight afterwards stores without it, because the index
/// attaches once itself and a second match rewrites the same junction rows.
#[allow(clippy::too_many_arguments)]
pub(crate) fn store_track(
    install: u64,
    activity_id: &str,
    coords: Vec<GpsPoint>,
    series: crate::persistence::ElevationSeries,
    sport: String,
    streams: &[crate::net::types::StreamDto],
    times: &[u32],
    attach: bool,
) -> Option<(bool, u32, u64)> {
    let elevation_state = elevation_state_of(&coords);
    let elevation_source = crate::persistence::elevation_source_of(&coords, series);

    // Store directly in engine, then attach: junction rows against the
    // existing catalogue so visits and laps are current while the download
    // runs. New sections wait for conditioning.
    let (stored, attached_portions, time_stream_persisted) =
        crate::persistence::with_persistent_engine_for(install, |engine| {
            let mut time_stream_persisted = false;
            let added = engine.add_activity(activity_id.to_string(), coords, sport);
            let ok = added.is_ok();
            let track_changed = added.is_ok_and(|changed| !changed.is_empty());
            if ok {
                // The insert replaces the row and resets the column, so
                // provenance is recorded after the points land.
                if let Err(e) = engine
                    .record_elevation_state(&[(activity_id.to_string(), elevation_state)])
                    .and_then(|()| {
                        engine
                            .record_elevation_source(&[(activity_id.to_string(), elevation_source)])
                    })
                {
                    log::warn!(
                        "[Elevation] {} stored without provenance: {}",
                        activity_id,
                        e
                    );
                }
                // The series are empty unless the fetch was widened. The clock
                // came in the same response and index space, so storing it
                // spares the pass behind this one a request per activity. The
                // track is already down, so a failure here costs the series
                // and not the activity. The attach below fills this activity's
                // lap times at insert, and the batch's backfill runs once in
                // `attach_finalize`.
                let clock = (!times.is_empty()).then_some(times);
                match engine.store_track_series(activity_id, streams, clock) {
                    Ok(clock) => time_stream_persisted = clock,
                    Err(e) => {
                        log::warn!("[Streams] {} stored without its series: {}", activity_id, e)
                    }
                }
            }
            let portions = if ok && attach {
                engine.attach_after_store(activity_id, track_changed)
            } else {
                0
            };
            (ok, portions, time_stream_persisted)
        })?;

    if stored {
        crate::observer::notify(Announcement::GpsTrackStored(activity_id.to_string()));
        // Announced with the write lock released, the same reason the track is.
        if time_stream_persisted {
            crate::observer::notify(Announcement::TimeStreamsStored(vec![
                activity_id.to_string(),
            ]));
        }
    }

    Some((stored, attached_portions, install))
}

/// Start one fetch+store run on the process credential and answer its id.
///
/// The id is what `take_fetch_and_store_result` reads back with. The app starts
/// its runs through the GPS pass, and the tests drive one run through here.
#[cfg(test)]
pub(crate) fn start_fetch_and_store(
    activity_ids: Vec<String>,
    sport_types: Vec<ActivitySportMapping>,
    priority: queue::DownloadPriority,
) -> f64 {
    init_logging();
    let run = next_fetch_run();
    // Credentials are held by the sync service, never passed per call. Without
    // one there is nothing to fetch, so settle the progress + result contract
    // immediately rather than spawning a thread that can only fail.
    // The athlete is read with the transport, so the run is gated on the one
    // whose credential it carries.
    let Some(Ok(session)) = crate::net::sync::current_session() else {
        info!("[RUST: start_fetch_and_store] No credentials set");
        store_fetch_run_result(
            run,
            FetchAndStoreResult {
                synced_ids: vec![],
                total: activity_ids.len() as u32,
                failed_ids: activity_ids,
                owed_ids: vec![],
                success_count: 0,
                total_points: 0,
            },
        );
        return run as f64;
    };
    let athlete_id = session.account().to_string();
    start_fetch_and_store_run(
        run,
        activity_ids,
        sport_types,
        priority,
        ActivityFetcher::with_session(session),
        Some(athlete_id),
    ) as f64
}

#[cfg(test)]
pub(crate) fn start_fetch_and_store_with_fetcher(
    activity_ids: Vec<String>,
    sport_types: Vec<ActivitySportMapping>,
    priority: queue::DownloadPriority,
    fetcher: ActivityFetcher,
) -> f64 {
    start_fetch_and_store_run(
        next_fetch_run(),
        activity_ids,
        sport_types,
        priority,
        fetcher,
        None,
    ) as f64
}

/// [`start_fetch_and_store_with_fetcher`] with the end hook a pass gives it.
#[cfg(test)]
pub(crate) fn start_fetch_and_store_ending_with_fetcher(
    activity_ids: Vec<String>,
    fetcher: ActivityFetcher,
    on_end: impl FnOnce(PassEnd, RunTally) + Send + 'static,
) -> f64 {
    start_fetch_and_store_run_ending(
        next_fetch_run(),
        activity_ids,
        vec![],
        queue::DownloadPriority::Bulk,
        fetcher,
        None,
        Some(Box::new(on_end)),
    ) as f64
}
/// Start one bulk run for the GPS pass, calling `on_end` with how it ended
/// once the run has ended, however it ends. `None` with no credential held.
pub(crate) fn start_fetch_and_store_pass(
    activity_ids: Vec<String>,
    sport_types: Vec<ActivitySportMapping>,
    on_end: impl FnOnce(PassEnd, RunTally) + Send + 'static,
) -> Option<u64> {
    let Some(Ok(session)) = crate::net::sync::current_session() else {
        return None;
    };
    let athlete_id = session.account().to_string();
    Some(start_fetch_and_store_run_ending(
        next_fetch_run(),
        activity_ids,
        sport_types,
        queue::DownloadPriority::Bulk,
        ActivityFetcher::with_session(session),
        Some(athlete_id),
        Some(Box::new(on_end)),
    ))
}

use crate::net::gps_pass::{PassEnd, RunTally};

type OnRunEnd = Box<dyn FnOnce(PassEnd, RunTally) + Send>;

/// Calls the run's end hook when the fetch thread leaves, a panic included, so
/// a pass that unwinds still frees the pass slot.
struct RunEnd {
    end: PassEnd,
    tally: RunTally,
    on_end: Option<OnRunEnd>,
}

impl Drop for RunEnd {
    fn drop(&mut self) {
        if let Some(on_end) = self.on_end.take() {
            on_end(self.end, std::mem::take(&mut self.tally));
        }
    }
}

/// The thread fetching one pass of tracks.
///
/// Left without a join, which is an unwind out of the storing loop, it asks
/// the run to stop and waits for the thread. Otherwise the thread detaches and
/// the dispatch loop keeps requesting tracks for a receiver that is gone, beside
/// the next run's own fetch.
pub(crate) struct FetchThread {
    pub(crate) run: u64,
    pub(crate) handle: Option<std::thread::JoinHandle<()>>,
}

impl FetchThread {
    /// Wait for the thread, and say whether it ended without panicking.
    fn join(&mut self) -> bool {
        self.handle
            .take()
            .is_none_or(|handle| handle.join().is_ok())
    }
}

impl Drop for FetchThread {
    fn drop(&mut self) {
        if self.handle.is_some() {
            queue::cancel_download(self.run);
            self.join();
        }
    }
}

#[cfg(test)]
fn start_fetch_and_store_run(
    run: u64,
    activity_ids: Vec<String>,
    sport_types: Vec<ActivitySportMapping>,
    priority: queue::DownloadPriority,
    fetcher: ActivityFetcher,
    signed_in_as: Option<String>,
) -> u64 {
    start_fetch_and_store_run_ending(
        run,
        activity_ids,
        sport_types,
        priority,
        fetcher,
        signed_in_as,
        None,
    )
}

/// `signed_in_as` is the athlete whose credential the fetcher carries. The run
/// stops dispatching, storing and asking for time streams once that athlete is
/// no longer the one signed in, the way a cancel stops it. Only the test seam
/// above passes `None`, for a fetcher aimed at a mock with no credential held.
fn start_fetch_and_store_run_ending(
    run: u64,
    activity_ids: Vec<String>,
    sport_types: Vec<ActivitySportMapping>,
    priority: queue::DownloadPriority,
    fetcher: ActivityFetcher,
    signed_in_as: Option<String>,
    on_end: Option<OnRunEnd>,
) -> u64 {
    use crate::elapsed_ms;
    use std::collections::HashMap;

    let signed_in = move || {
        signed_in_as
            .as_deref()
            .is_none_or(crate::net::sync::still_signed_in)
    };

    let ffi_start = Instant::now();
    info!(
        "[RUST: start_fetch_and_store] FFI called with {} activities (run {})",
        activity_ids.len(),
        run
    );
    let install = crate::persistence::engine_install();

    // Build sport type lookup, and alongside it the set of activities the
    // fetch widens for, which is every one: the library keeps every series.
    let sport_map_start = Instant::now();
    let wide_ids: std::collections::HashSet<String> =
        sport_types.iter().map(|m| m.activity_id.clone()).collect();
    let sport_map: HashMap<String, String> = sport_types
        .into_iter()
        .map(|m| (m.activity_id, m.sport_type))
        .collect();
    info!(
        "[RUST: start_fetch_and_store] Built sport map with {} entries ({} ms)",
        sport_map.len(),
        elapsed_ms(sport_map_start)
    );

    // Join the queue here rather than on the fetch thread, so a caller holding
    // a run id already reads as busy the first time it polls.
    queue::enqueue_download(run, activity_ids.len() as u32, priority);

    info!(
        "[RUST: start_fetch_and_store] Spawning background thread ({} ms)",
        elapsed_ms(ffi_start)
    );

    let activity_ids_clone = activity_ids.clone();

    // Built before the spawn, so a spawn the system refuses drops it with the
    // closure and still tells the pass slot the run is over.
    let ended = RunEnd {
        // Cancelled until a pass says otherwise: a run dismissed before it
        // starts, or a panic before any pass ends, settled nothing.
        end: PassEnd::Cancelled,
        tally: RunTally::default(),
        on_end,
    };

    // Spawn background thread
    let spawned = crate::threads::try_spawn_named("veloq-gps", move || {
        // Declared before the slot so it drops after it: a pass the hook
        // starts joins a queue this run has already left.
        // Captures the whole guard: a closure that only assigned its `end`
        // field would capture that field and leave the hook behind.
        let mut ended = ended;
        // The run leaves the queue on the way out of this thread however it
        // leaves. A panic unwinds this one thread and the process carries on,
        // so the tail below is not reached and the only consumer polls forever.
        // Waiting for the head serialises the three callers: a map tap landing
        // during a background download runs after it rather than over it.
        let _slot = queue::hold_download_slot(run);
        let thread_start = Instant::now();
        if queue::download_cancelled(run) || crate::persistence::engine_install() != install {
            store_fetch_run_result(
                run,
                FetchAndStoreResult {
                    synced_ids: vec![],
                    failed_ids: vec![],
                    owed_ids: vec![],
                    total: 0,
                    success_count: 0,
                    total_points: 0,
                },
            );
            return;
        }
        info!(
            "[RUST: start_fetch_and_store] Thread started for {} activities",
            activity_ids.len()
        );

        // Runs on the shared process runtime instead of building a throwaway
        // 4-thread runtime per call.

        // Fetch GPS data. The results come down a channel as they land rather
        // than back as one `Vec`: 490 activities at 5,000 points is roughly
        // 80 MB of tracks plus half a megabyte of series apiece, and collecting
        // them first held all of it in the window before a single row was
        // written, then lost the lot to a kill. Storage now runs alongside the
        // download.
        let fetch_start = Instant::now();
        // Store directly in persistent engine (NO FFI round-trip!)
        use crate::persistence::sections::conditioning;
        // Each store sweeps its tiles and would ask for a pass as the sweep
        // ends. The tail below starts the one pass the whole run owes.
        let tile_passes = crate::persistence::tiles::defer_tile_passes();
        let ingest = conditioning::IngestDownload::begin(install);
        let storage_start = Instant::now();
        let mut synced_ids = Vec::new();
        let mut failed_ids = Vec::new();
        let mut owed_ids = Vec::new();
        let mut total_points: usize = 0;
        let mut total_attached_portions: u32 = 0;
        let mut fetch_success_count = 0usize;
        let mut auth_checked = false;
        let mut install_closed = false;
        let num_results = activity_ids_clone.len();

        // PERF ASSESSMENT: Storage is currently SEQUENTIAL (one activity at a time)
        // SQLite doesn't support concurrent writes, but we could batch inserts
        info!(
            "[RUST: PERF] Storage: processing up to {} activities SEQUENTIALLY (SQLite limitation)",
            num_results
        );

        // A bulk run asks the attempt store about every id, so a track that
        // failed is remembered by the engine and backs off on its schedule. A
        // run for one activity somebody is waiting on is not held back by it.
        let uses_store = priority == queue::DownloadPriority::Bulk;
        let mut offered = activity_ids_clone.clone();
        let mut pass = 0u32;
        let mut run_settled = crate::net::tracks::attempts::SettledFailures::default();

        'passes: loop {
            pass += 1;
            let mut backing_off: Vec<String> = Vec::new();
            let mut to_fetch = offered.clone();
            if uses_store {
                let Some(claims) = crate::net::tracks::attempts::claim_tracks(
                    install,
                    &offered,
                    crate::persistence::attempts::now_ms(),
                ) else {
                    install_closed = true;
                    break 'passes;
                };
                to_fetch = claims.taken;
                backing_off = claims.backing_off;
                // Ids that only just failed free on the store's own schedule,
                // so a later pass waits for that rather than for a timer here.
                if to_fetch.is_empty()
                    && pass > 1
                    && let Some(frees_at) = claims.frees_at
                {
                    let wait = frees_at - crate::persistence::attempts::now_ms();
                    if wait <= crate::net::tracks::attempts::MAX_RETRY_WAIT_MS {
                        pass -= 1;
                        let ready =
                            Instant::now() + std::time::Duration::from_millis(wait.max(0) as u64);
                        while Instant::now() < ready
                            && !queue::download_cancelled(run)
                            && signed_in()
                        {
                            std::thread::sleep(std::time::Duration::from_millis(50));
                        }
                        if queue::download_cancelled(run) || !signed_in() {
                            break 'passes;
                        }
                        continue 'passes;
                    }
                }
            }
            // Still owed, but not asked for in this run: the run gave up on
            // nothing here, so it is not reported as failed.
            owed_ids.extend(backing_off);
            if to_fetch.is_empty() {
                // Nothing left to ask for is a settled run, unless it was cut
                // short before the first pass could say so.
                if pass == 1 && !queue::download_cancelled(run) && signed_in() {
                    ended.end = PassEnd::Settled;
                }
                break 'passes;
            }

            let mut leases = crate::net::tracks::attempts::TrackLeases::hold(install, &[]);
            if uses_store {
                leases = crate::net::tracks::attempts::TrackLeases::hold(install, &to_fetch);
            }
            let (result_tx, result_rx) =
                std::sync::mpsc::channel::<(ActivityMapResult, tokio::sync::OwnedSemaphorePermit)>(
                );
            let fetch_ids = to_fetch.clone();
            let fetch_signed_in = signed_in.clone();
            let pass_wide = wide_ids.clone();
            // Its own fetcher over a clone of the same session, so the pooled
            // client, the governor and the retry policy are still shared and the
            // time-stream pass below keeps the one it was given.
            let downloader = ActivityFetcher::with_session(fetcher.session().clone());
            let spawned_fetch = crate::threads::try_spawn_named("veloq-gps-fetch", move || {
                crate::runtime::block_on(downloader.fetch_activity_maps_into(
                    run,
                    fetch_ids,
                    pass_wide,
                    None,
                    fetch_signed_in,
                    move |result, permit| {
                        // A send that fails means the storing loop has stopped,
                        // which is a cancel: the result is dropped rather than
                        // queued for nobody.
                        result_tx.send((result, permit)).ok();
                    },
                ));
            });
            let handle = match spawned_fetch {
                Ok(handle) => handle,
                Err(error) => {
                    // Nothing was requested, so the tracks are owed and the
                    // leases go back deferred as the guard drops.
                    info!(
                        "[RUST: start_fetch_and_store] Could not start the fetch thread: {error}"
                    );
                    owed_ids.extend(to_fetch);
                    break 'passes;
                }
            };
            let mut fetch = FetchThread {
                run,
                handle: Some(handle),
            };
            let mut pass_failed: Vec<(String, String)> = Vec::new();
            let mut pass_landed: Vec<String> = Vec::new();
            let mut pass_refused: Vec<(String, crate::persistence::TrackRefusalKind)> = Vec::new();

            for (idx, (result, _permit)) in result_rx.into_iter().enumerate() {
                // Between activities, never inside one: a track stops being half
                // written here, and the rows already stored stay whole.
                if queue::download_cancelled(run) {
                    info!(
                        "[RUST: start_fetch_and_store] Cancelled after {}/{} activities",
                        idx, num_results
                    );
                    break;
                }
                // A sign-out ends the run like a cancel: what lands after it
                // belongs to an athlete the app has been asked to forget.
                if !signed_in() {
                    info!(
                        "[RUST: start_fetch_and_store] Signed out after {}/{} activities",
                        idx, num_results
                    );
                    break;
                }
                if crate::persistence::engine_install() != install {
                    install_closed = true;
                    break;
                }
                if !auth_checked
                    && result.error.as_deref()
                        == Some(crate::net::tracks::attempts::UNAUTHORIZED_ERROR)
                {
                    auth_checked = true;
                    if let Some(Ok(session)) = crate::net::sync::current_session() {
                        crate::runtime::block_on(park_track_auth_failure(&result, &session));
                    }
                }
                if result.success {
                    fetch_success_count += 1;
                }
                let activity_start = Instant::now();
                // The same gate the single-activity path uses, so the two cannot
                // drift on what counts as a usable track.
                match usable_track(&result) {
                    Ok(coords) => {
                        {
                            {
                                // Get sport type
                                let sport = crate::sport::sport_or_unknown(
                                    sport_map.get(&result.activity_id).map(String::as_str),
                                )
                                .to_string();

                                // Capture point count before moving coords
                                let point_count = coords.len();

                                let Some((stored, attached_portions, store_install)) =
                                    store_downloaded_track(
                                        install,
                                        &result.activity_id,
                                        coords,
                                        crate::persistence::ElevationSeries::Device,
                                        sport,
                                        &result.streams,
                                        &result.times,
                                    )
                                else {
                                    install_closed = true;
                                    break;
                                };
                                total_points += point_count;
                                total_attached_portions += attached_portions;

                                let activity_time = elapsed_ms(activity_start);
                                if stored {
                                    if idx == 0 || idx == num_results - 1 || activity_time > 10 {
                                        info!(
                                            "[RUST: PERF] Storage[{}/{}]: {} ({} points) in {} ms",
                                            idx + 1,
                                            num_results,
                                            result.activity_id,
                                            point_count,
                                            activity_time
                                        );
                                    }
                                    pass_landed.push(result.activity_id.clone());
                                    synced_ids.push(result.activity_id);
                                    // Conditioning cadence: during a long
                                    // backfill, a detection run fires every
                                    // CONDITIONING_BATCH_ADDS stores so the
                                    // catalogue grows while the download runs.
                                    conditioning::note_stored_for(store_install, 1);
                                    if crate::persistence::engine_install() == install {
                                        conditioning::maybe_condition_backfill();
                                    }
                                } else {
                                    pass_failed.push((
                                        result.activity_id,
                                        crate::net::tracks::attempts::NOT_STORED_ERROR.to_string(),
                                    ));
                                }
                            }
                        }
                    }
                    Err(refusal) => {
                        if counts_as_failure(&refusal) {
                            let error = result.error.clone().unwrap_or_default();
                            pass_failed.push((result.activity_id, error));
                        } else {
                            // No track to get is a final answer, not a failure,
                            // and it is remembered so the next run does not ask.
                            if let Some(kind) = final_refusal(&refusal) {
                                pass_refused.push((result.activity_id.clone(), kind));
                            }
                            pass_landed.push(result.activity_id);
                        }
                    }
                }
            }

            // The fetch thread is done once the channel closed, but a cancel drops
            // the receiver first, so join it rather than leave it detached against
            // a run this one has already reported on.
            let fetch_ended = fetch.join();
            if !fetch_ended {
                info!("[RUST: start_fetch_and_store] The fetch thread panicked");
            }
            let stopped =
                !fetch_ended || install_closed || queue::download_cancelled(run) || !signed_in();
            let retry = !stopped
                && pass < crate::net::tracks::attempts::MAX_TRACK_PASSES
                && pass_failed.iter().any(|(_, error)| {
                    !crate::net::tracks::attempts::says_nothing_about_the_activity(error)
                });
            if uses_store {
                let unattempted: Vec<String> = to_fetch
                    .iter()
                    .filter(|id| {
                        !pass_landed.contains(id) && !pass_failed.iter().any(|(f, _)| f == *id)
                    })
                    .cloned()
                    .collect();
                run_settled.note_pass(&pass_failed, &pass_landed);
                crate::net::tracks::attempts::release_tracks(
                    install,
                    &pass_landed,
                    &pass_refused,
                    &pass_failed,
                    &unattempted,
                    crate::persistence::attempts::now_ms(),
                );
            }
            leases.hand_over();
            // The last pass says what the run ended on, and a pass cut short
            // says it was cancelled whatever its last failure read.
            ended.end = if stopped {
                PassEnd::Cancelled
            } else {
                crate::net::tracks::attempts::run_end(&pass_failed)
            };
            // A track the budget held back is owed, not failed: it is neither
            // re-offered in this run nor reported as missing.
            offered = Vec::new();
            for (id, error) in &pass_failed {
                if crate::net::tracks::attempts::held_back(error) {
                    owed_ids.push(id.clone());
                } else {
                    offered.push(id.clone());
                }
            }
            if !retry {
                // The run reports as failed only what it gave up on itself. A
                // lost connection says nothing about the track, and the
                // reconnect retries it, so it is owed.
                for id in offered.drain(..) {
                    let lost = pass_failed.iter().any(|(f, error)| {
                        *f == id && crate::net::tracks::attempts::network_absent(error)
                    });
                    if lost {
                        owed_ids.push(id);
                    } else {
                        failed_ids.push(id);
                    }
                }
                break 'passes;
            }
        }

        // One settled run, however many passes it took and wherever it left:
        // a run that was cancelled, signed out or lost its install settled
        // nothing.
        if uses_store && !install_closed && !queue::download_cancelled(run) && signed_in() {
            crate::net::tracks::attempts::record_settled_failures(install, &run_settled.into_ids());
        }

        // Time streams for the activities that landed. TypeScript used to
        // fetch these itself, concurrently with this download; doing it here
        // keeps every request behind the one governor and leaves the section
        // maths with nothing left to fetch.
        if !synced_ids.is_empty() && !install_closed {
            let missing = crate::persistence::with_persistent_engine_for(install, |engine| {
                engine.get_activities_missing_time_streams(&synced_ids)
            });
            let missing = missing.unwrap_or_else(|| {
                install_closed = true;
                Vec::new()
            });
            // A chunk at a time, fetched together rather than one after the
            // other. Serially this was one round trip per activity on the tail
            // of the sync, after the concurrent batch had already finished.
            // The chunk is what bounds the memory: a two-hour ride at 1 Hz is
            // about 29 KB of `u32`, so a whole 500-activity pass held in one
            // go would be tens of megabytes for no reason.
            'time_streams: for chunk in missing.chunks(TIME_STREAM_CONCURRENCY) {
                if queue::download_cancelled(run) {
                    info!("[RUST: start_fetch_and_store] Cancelled before the remaining streams");
                    break;
                }
                if !signed_in() {
                    info!("[RUST: start_fetch_and_store] Signed out before the remaining streams");
                    break;
                }
                if crate::persistence::engine_install() != install {
                    install_closed = true;
                    break;
                }
                // The chunk holds the intervals.icu ids the track pass just
                // landed, which the URL names as they are.
                let fetched = crate::runtime::block_on(async {
                    let requests = chunk.iter().map(|activity_id| {
                        let session = fetcher.session();
                        async move {
                            let result = crate::net::source::Source::time_stream(
                                session,
                                activity_id,
                                crate::net::governor::Lane::Backfill.into(),
                            )
                            .await;
                            (activity_id.clone(), result)
                        }
                    });
                    futures::future::join_all(requests).await
                });
                // One refusal speaks for the rest of the list, as it does for
                // the tracks: the chunk already fetched is kept, and nothing
                // further is asked for.
                let mut refused = false;
                let mut held_until = None;
                for (activity_id, result) in fetched {
                    if queue::download_cancelled(run) || !signed_in() {
                        break 'time_streams;
                    }
                    if crate::persistence::engine_install() != install {
                        install_closed = true;
                        break 'time_streams;
                    }
                    match result {
                        // An empty answer is stored as a zero-length row, the
                        // same as the backfill lane does. This request asked
                        // for one activity's `time` and upstream said there is
                        // none, so the row records that the question was put
                        // and the activity leaves the missing list for good.
                        Ok(times) => {
                            let stored =
                                crate::persistence::with_persistent_engine_for(install, |engine| {
                                    engine.store_time_streams_flat(
                                        std::slice::from_ref(&activity_id),
                                        &times,
                                        &[0],
                                    )
                                });
                            // Announced with the engine lock released, and only
                            // when the write landed.
                            if stored.is_none() {
                                install_closed = true;
                                break 'time_streams;
                            } else if stored.is_some_and(|p| !p.is_empty()) {
                                crate::observer::notify(Announcement::TimeStreamsStored(vec![
                                    activity_id.clone(),
                                ]));
                            }
                        }
                        Err(crate::net::transport::NetError::Unauthorized) => refused = true,
                        // A refusal speaks for every chunk after this one.
                        // The streams it held stay missing, and the engine's
                        // wake-up asks for them once it lifts.
                        Err(e) if e.is_refusal() => {
                            held_until = fetcher
                                .transport()
                                .refusal_lifts_at(&e, chrono::Utc::now())
                                .max(held_until);
                        }
                        Err(e) => info!(
                            "[RUST: start_fetch_and_store] Time stream {} failed: {}",
                            activity_id, e
                        ),
                    }
                }
                if let Some(at) = held_until {
                    info!("[RUST: start_fetch_and_store] Time streams refused until {at}");
                    crate::net::resume::resume_at(at);
                    break;
                }
                if refused {
                    if let Some(Ok(session)) = crate::net::sync::current_session() {
                        crate::runtime::block_on(crate::net::sync::park_auth_expired(&session));
                    }
                    break;
                }
            }

            // Attach batch tail: one regroup (ingest marked groups dirty) or
            // one indicator recompute for the whole batch, never per activity.
            // Runs after the time streams so lap times are real, not estimated.
            let finalised = if install_closed {
                None
            } else {
                crate::persistence::with_persistent_engine_for(install, |engine| {
                    let finalised = engine.attach_finalize(total_attached_portions, true);
                    engine.settle_best_efforts_judgement();
                    finalised
                })
            };
            if finalised.is_none() {
                install_closed = true;
            }
            // Sync-end cadence: a batch too small for the backfill threshold
            // still gets its detection run, started here rather than by the
            // app after the fact. The download's stores are over, so the
            // ingest ends first and this run is the one that can close it.
            drop(ingest);
            if finalised.is_some() {
                conditioning::condition_pending_for_install(install);
            }
            if finalised.is_some()
                && let Some(scheduled) =
                    crate::persistence::with_persistent_engine_for(install, |engine| {
                        engine
                            .detection_enabled()
                            .then(|| engine.schedule_regroup())
                            .flatten()
                    })
                    .flatten()
            {
                scheduled.start();
            }
        }

        info!(
            "[RUST: start_fetch_and_store] Fetch complete: {}/{} successful ({} ms)",
            fetch_success_count,
            num_results,
            elapsed_ms(fetch_start)
        );

        let storage_time = elapsed_ms(storage_start);
        let avg_per_activity = if !synced_ids.is_empty() {
            storage_time / synced_ids.len() as u64
        } else {
            0
        };
        info!(
            "[RUST: PERF] Storage complete: {} activities, {} points in {} ms (avg {} ms/activity)",
            synced_ids.len(),
            total_points,
            storage_time,
            avg_per_activity
        );

        let success_count = synced_ids.len() as u32;
        let total = (synced_ids.len() + failed_ids.len() + owed_ids.len()) as u32;

        info!(
            "[RUST: start_fetch_and_store] Storage complete: {} synced, {} failed, {} owed, {} total points ({} ms)",
            success_count,
            failed_ids.len(),
            owed_ids.len(),
            total_points,
            elapsed_ms(storage_start)
        );
        let total_time = elapsed_ms(thread_start);

        // Spawn background heatmap tile generation with the new GPS data
        if success_count > 0 && !install_closed {
            crate::persistence::with_persistent_engine_for(install, |engine| {
                // The ground the athlete's own regions need, pinned, on the
                // same trigger and for the same reason: a sync that stored a
                // track is what moves the bounds both passes key on.
                crate::basemap::start_ground_preseed();
                let centres = engine.preview_centres(u32::MAX);
                crate::basemap::seed_terrain_background(
                    centres
                        .into_iter()
                        .map(|centre| (centre.lat, centre.lng))
                        .collect(),
                );
                engine.start_tile_pass();
                // The tracks brought their rides' curves with them, so the
                // library curves are worked out from them now.
                crate::persistence::fitness::curves_local::fold_stored(&engine.db);
            });
            crate::persistence::new_ground::start_pass();
        }
        // After the start and outside the lock: a pass held back during the
        // run is asked for now, and the pass just started refuses it.
        drop(tile_passes);

        ended.tally = RunTally {
            landed: success_count,
            failed: failed_ids.len() as u32,
            owed: owed_ids.len() as u32,
            landed_ids: synced_ids.clone(),
            failed_ids: failed_ids.clone(),
            owed_ids: owed_ids.clone(),
        };

        // File the result under this run, so only the caller that started it
        // can read it back.
        store_fetch_run_result(
            run,
            FetchAndStoreResult {
                synced_ids,
                failed_ids,
                owed_ids,
                total,
                success_count,
                total_points: total_points as u32,
            },
        );

        info!(
            "[RUST: start_fetch_and_store] Thread complete ({} ms)",
            total_time
        );
    });

    if let Err(error) = spawned {
        // The closure and the run's end hook went with the refused thread, so
        // the pass slot is free; the queue entry and the result are still
        // owed to whoever polls this run.
        info!("[RUST: start_fetch_and_store] Could not start the run thread: {error}");
        queue::leave_download_queue(run);
        store_fetch_run_result(
            run,
            FetchAndStoreResult {
                synced_ids: vec![],
                failed_ids: vec![],
                owed_ids: vec![],
                total: 0,
                success_count: 0,
                total_points: 0,
            },
        );
    }

    run
}

/// Results of finished fetch+store runs, keyed by the run that produced them.
///
/// There was one slot for the whole process and three callers: the foreground
/// GPS sync, the headless push task and the map's single-activity download. A
/// silent push arriving during a sync is ordinary, and whichever of them read
/// first took the other's result and acted on it, while the second read nothing
/// and reported a download that had really happened as a failure. The map's
/// caller never reads at all, so it left one behind for the next reader to
/// find.
///
/// A run id is minted per start and the result is filed under it, so a caller
/// can only ever read back what its own start produced.
static FETCH_AND_STORE_RESULTS: std::sync::Mutex<Vec<(u64, FetchAndStoreResult)>> =
    std::sync::Mutex::new(Vec::new());

/// How many finished-but-unread results are kept. A caller that unmounts before
/// reading leaves one behind, so this is bounded rather than growing for the
/// life of the process. The oldest goes first: a result nobody has read after
/// eight more runs is not going to be read.
const MAX_UNREAD_FETCH_RESULTS: usize = 8;

pub(crate) fn next_fetch_run() -> u64 {
    queue::next_download_run()
}

pub(crate) fn store_fetch_run_result(run: u64, result: FetchAndStoreResult) {
    let mut guard = FETCH_AND_STORE_RESULTS.lock_recover();
    guard.retain(|(id, _)| *id != run);
    guard.push((run, result));
    while guard.len() > MAX_UNREAD_FETCH_RESULTS {
        guard.remove(0);
    }
}

pub(crate) fn take_fetch_run_result(run: u64) -> Option<FetchAndStoreResult> {
    let mut guard = FETCH_AND_STORE_RESULTS.lock_recover();
    let at = guard.iter().position(|(id, _)| *id == run)?;
    Some(guard.remove(at).1)
}

/// Fetch one activity's track, store it, and index it against the catalogue.
///
/// One blocking call, for a caller with no run loop. A push handler in Kotlin
/// or Swift holds an activity id, a budget measured in seconds and no way to
/// poll: `start_fetch_and_store` arms a global slot and hands back a run id,
/// which is the right shape for a screen watching a progress bar and the wrong
/// one here. This returns what happened, or says why nothing did.
///
/// The three steps each already exist and were only ever composed by the batch
/// path, in a thread that reports through that slot. Composing them here is
/// what lets a native caller hold an id and get a sentence out of it.
#[cfg(test)]
pub(crate) fn fetch_and_index_activity(
    activity_id: String,
    sport_type: String,
) -> Result<Option<crate::FfiIndexActivitySummary>, crate::VeloqError> {
    fetch_and_index_activity_for(
        crate::persistence::engine_install(),
        &activity_id,
        sport_type,
    )
}

/// [`fetch_and_index_activity`] against the library a caller started in: a
/// store or index after the install has moved is refused.
///
/// `Ok(None)` is a ride with no usable track, one recorded without GPS, which
/// has nothing to store or index. Only a failed fetch or a failed store is an
/// error.
pub(crate) fn fetch_and_index_activity_for(
    install: u64,
    activity_id: &str,
    sport_type: String,
) -> Result<Option<crate::FfiIndexActivitySummary>, crate::VeloqError> {
    init_logging();
    let started = Instant::now();
    let activity_id = activity_id.to_string();

    let fetcher =
        ActivityFetcher::from_credentials().map_err(|msg| crate::VeloqError::NotFound {
            msg: format!("credentials: {}", msg),
        })?;

    let signed_in_as = crate::net::sync::current_session()
        .and_then(|s| s.ok().map(|session| session.account().to_string()));

    // One id, and narrow: the extra series a wide fetch brings are for the
    // chart screens, and this call is paying a push's budget for a track and
    // an index. `fetch_activity_maps` resolves the upstream id itself.
    let mut results = crate::runtime::block_on(fetcher.fetch_activity_maps(
        // Outside the queue: this is the push task's own one-activity fetch and
        // it speaks for no run, so nothing counts it and nothing waits on it.
        0,
        vec![activity_id.clone()],
        Default::default(),
        None,
    ));
    let result = results.pop().ok_or_else(|| crate::VeloqError::NotFound {
        msg: format!("no result for {}", activity_id),
    })?;
    if result.error.as_deref() == Some(crate::net::tracks::attempts::UNAUTHORIZED_ERROR)
        && let Some(Ok(session)) = crate::net::sync::current_session()
    {
        crate::runtime::block_on(park_track_auth_failure(&result, &session));
    }

    // A plain sign-out keeps the library, so the install cannot see it: the
    // credential the fetch ran on is what says nothing more may be stored.
    if !signed_in_as
        .as_deref()
        .is_some_and(crate::net::sync::still_signed_in)
    {
        return Err(crate::VeloqError::NotInitialized);
    }

    let coords = match usable_track(&result) {
        Ok(coords) => coords,
        Err(TrackRefusal::Fetch(e)) => {
            return Err(crate::VeloqError::NotFound { msg: e });
        }
        // A ride with no usable track has nothing to index. The caller reads
        // what it has without one, as the Android path does.
        Err(TrackRefusal::NoTrack | TrackRefusal::TooShort) => return Ok(None),
    };

    let point_count = coords.len();
    let (stored, _attached, _install) = store_track(
        install,
        &activity_id,
        coords,
        crate::persistence::ElevationSeries::Device,
        sport_type,
        &result.streams,
        &result.times,
        false,
    )
    .ok_or(crate::VeloqError::NotInitialized)?;
    if !stored {
        return Err(crate::VeloqError::database(format!(
            "store failed for {}",
            activity_id
        )));
    }

    let summary = index_stored_track(install, &activity_id)?.ok_or_else(|| {
        crate::VeloqError::database(format!("no stored track to index for {activity_id}"))
    })?;

    info!(
        "[RUST: fetch_and_index_activity] {} ({} points) in {} ms",
        activity_id,
        point_count,
        crate::elapsed_ms(started)
    );
    Ok(Some(crate::FfiIndexActivitySummary::from(summary)))
}

/// Index one stored track against the catalogue, in the library a caller
/// started in, and move the token a foreground engine reads.
///
/// `Ok(None)` is an activity with no track stored, an indoor ride or a manual
/// entry, which has nothing to index.
pub(crate) fn index_stored_track(
    install: u64,
    activity_id: &str,
) -> Result<Option<crate::sections::IndexActivitySummary>, crate::VeloqError> {
    let indexed = crate::persistence::with_persistent_engine_for(install, |engine| {
        if !engine.has_activity(activity_id) {
            return Ok(None);
        }
        let indexed = engine.index_new_activity(activity_id);
        // Inside the take that indexed, so this costs no second one. A
        // foreground engine in another process is now behind the file by a
        // track, a metrics row and whatever junction rows the index wrote, and
        // the token is the only thing that will tell it so. An engine that
        // notes its own write advances what it has seen, so the app's own
        // fetch costs itself no reload.
        if let Err(e) = engine.note_external_write() {
            log::warn!("[RUST: index_stored_track] {activity_id} indexed without a token: {e}");
        }
        indexed.map(Some)
    })
    .ok_or(crate::VeloqError::NotInitialized)?
    .map_err(crate::VeloqError::database)?;
    Ok(indexed.map(|(summary, scheduled)| {
        if let Some(scheduled) = scheduled {
            scheduled.start();
        }
        summary
    }))
}
