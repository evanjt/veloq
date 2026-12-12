//! Fetching one activity's track from `streams.json` through the shared `Transport`.

use super::queue::{
    abort_notify, download_abort_requested, download_cancelled, increment_run_download_progress,
    run_priority, track_lane, wait_out_interactive_runs,
};
use crate::elapsed_ms;
use crate::governor::Lane;
use crate::net::LiveSource;
use crate::net::source::Source;
use crate::net::transport::{NetError, Transport};
use crate::net::types::{StreamDto, parse_streams};
use crate::poison::Recover;
use log::{debug, info};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Instant;

// Retry and dispatch pace are the transport's job now, so this module only
// decides how many activities may be in flight at once.
pub(crate) const MAX_CONCURRENCY: usize = 50; // Network latency ~200-400ms per activity

/// One activity's track as fetched: coordinates, the elevation that belongs to
/// each of them, and the bytes the body cost.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityMapResult {
    pub activity_id: String,
    pub latlngs: Option<Vec<[f64; 2]>>,
    /// Same length and same index space as `latlngs`, or `None` when the
    /// response carried no usable altitude. A sample with no altitude, or a
    /// non-finite one, is `None` at its own index rather than a fabricated
    /// number.
    pub elevations: Option<Vec<Option<f64>>>,
    /// Whether `elevations` is upstream's corrected series rather than the one
    /// the device recorded. False when there are no elevations.
    #[serde(default)]
    pub elevation_corrected: bool,
    /// Response body size after transfer decoding, for the throughput log.
    pub body_bytes: u32,
    /// The series the durable store holds, masked into the track's index
    /// space. Empty unless the fetch was widened, which only happens for an
    /// activity inside the retention window.
    pub streams: Vec<StreamDto>,
    /// Cumulative seconds at each stored point, in that same index space.
    /// Empty when upstream has no `time` for the activity or sent one out of
    /// step with the coordinates, which then still owes the second pass.
    pub times: Vec<u32>,
    pub success: bool,
    pub error: Option<String>,
}

/// Progress callback type
pub type ProgressCallback = Arc<dyn Fn(u32, u32) + Send + Sync>;

/// Running dispatch number, for the progress log only. Pacing, retry and
/// `Retry-After` all belong to the transport now.
struct DispatchCounter {
    dispatched_count: AtomicU32,
}

impl DispatchCounter {
    fn new() -> Self {
        Self {
            dispatched_count: AtomicU32::new(0),
        }
    }

    /// Next 1-based dispatch number.
    fn next_dispatch_number(&self) -> u32 {
        self.dispatched_count.fetch_add(1, Ordering::Relaxed) + 1
    }
}

/// Batch fetcher for activity maps and FIT files.
pub struct ActivityFetcher {
    session: LiveSource,
}

impl ActivityFetcher {
    /// Build a fetcher from the credential the sync service holds. Errors when
    /// no credential is set, rather than issuing an unauthenticated request.
    pub fn from_credentials() -> Result<Self, String> {
        let session =
            crate::objects::current_session().ok_or_else(|| "no credentials set".to_string())??;
        Ok(Self { session })
    }

    /// Build a fetcher over the signed-in athlete's session.
    pub fn with_session(session: LiveSource) -> Self {
        Self { session }
    }

    /// Build a fetcher over a caller-supplied transport, so tests can point it
    /// at a mock server. Every request it makes names an activity, so the
    /// session it builds names no athlete.
    #[cfg(test)]
    pub fn with_transport(transport: Transport) -> Self {
        Self::with_session(crate::net::live_source(transport, String::new()))
    }

    /// The session every request goes through, so callers can issue their own
    /// paced requests against the same client rather than building a second one.
    pub fn session(&self) -> &LiveSource {
        &self.session
    }

    /// The shared transport, for the pacing and refusal state it carries.
    pub fn transport(&self) -> &Transport {
        self.session.transport()
    }

    /// Download the raw FIT file for an activity.
    ///
    /// The error keeps its kind. The caller decides from it whether the activity
    /// has settled (upstream holds no file) or should be retried, and flattening
    /// it to a string made a transport blip indistinguishable from a 404.
    ///
    /// The lane is the caller's: a strength card the athlete opened is waiting
    /// on this, a batch behind a sync is not, and the batch ran on the
    /// Interactive lane and competed with the foreground for it.
    pub async fn download_fit_file(
        &self,
        activity_id: &str,
        lane: Lane,
    ) -> Result<Vec<u8>, NetError> {
        self.session.original_file(activity_id, lane.into()).await
    }
}

/// The intervals.icu id for each key that has one. Read once per batch, and
/// empty when the engine is not open, in which case each URL falls back to the
/// key it was given.
async fn upstream_ids(activity_ids: &[String]) -> std::collections::HashMap<String, String> {
    let ids = activity_ids.to_vec();
    crate::persistence::with_persistent_engine_blocking(move |engine| engine.intervals_ids(&ids))
        .await
        .unwrap_or_default()
}

impl ActivityFetcher {
    /// Fetch map data for multiple activities in parallel
    /// `wide_ids` names the activities inside the stream retention window.
    /// Those download every series the app can use; the rest stay on the three
    /// the track needs.
    pub async fn fetch_activity_maps(
        &self,
        run: u64,
        activity_ids: Vec<String>,
        wide_ids: std::collections::HashSet<String>,
        on_progress: Option<ProgressCallback>,
    ) -> Vec<ActivityMapResult> {
        let collected = std::sync::Mutex::new(Vec::with_capacity(activity_ids.len()));
        self.fetch_activity_maps_into(
            run,
            activity_ids,
            wide_ids,
            on_progress,
            || true,
            |result, _permit| collected.lock_recover().push(result),
        )
        .await;
        collected.into_inner().unwrap_or_else(|e| e.into_inner())
    }

    /// The same fetch, handing each result over the moment it lands.
    ///
    /// The collecting form above held every track and every series in a `Vec`
    /// until the last download finished, and the caller stored nothing until
    /// then: 490 activities at 5,000 points is roughly 80 MB of tracks plus
    /// half a megabyte of series apiece, resident in the window for the length
    /// of the download, and a kill lost all of it. `on_result` runs on the
    /// runtime as each activity completes, so storage runs alongside the
    /// download rather than behind it.
    ///
    /// It is called from inside the concurrent stream, so it must not block for
    /// long: the production caller sends down a channel and stores on a thread
    /// of its own.
    ///
    /// `signed_in` is asked before every dispatch and before every hand-over,
    /// beside the abort flag. A sign-out forgets the credential but not the
    /// transport this batch was built with, so without it the rest of the queue
    /// still goes out on the key the athlete asked the app to forget.
    pub async fn fetch_activity_maps_into(
        &self,
        run: u64,
        activity_ids: Vec<String>,
        wide_ids: std::collections::HashSet<String>,
        on_progress: Option<ProgressCallback>,
        signed_in: impl Fn() -> bool + Send + Sync,
        on_result: impl Fn(ActivityMapResult, tokio::sync::OwnedSemaphorePermit) + Send + Sync,
    ) {
        use futures::stream::{self, StreamExt};

        let abort_notify = abort_notify(run);
        if download_abort_requested(run) {
            return;
        }

        let lane = track_lane(run_priority(run));
        let total = activity_ids.len() as u32;
        let wide_ids = Arc::new(wide_ids);
        let wide_bytes = Arc::new(AtomicU32::new(0));
        // The caller holds the download slot around this, so the increments
        // below land against its own run.
        let completed = Arc::new(AtomicU32::new(0));
        let total_bytes = Arc::new(AtomicU32::new(0));
        // Counted as they land rather than tallied from a `Vec` that no longer
        // exists, which is the whole point of handing them over.
        let successes = AtomicU32::new(0);
        let failures = AtomicU32::new(0);
        let unauthorized = Arc::new(AtomicBool::new(false));
        let outstanding = Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENCY));
        let signed_in = &signed_in;

        info!(
            "[RUST: PERF] HTTP Fetch: {} activities, max {} concurrent (governor-paced)",
            total, MAX_CONCURRENCY
        );

        let start = Instant::now();

        // The URL names the activity upstream, the result names it locally.
        // Resolved once for the whole batch rather than per fetch, so the
        // dispatch loop never waits on the engine lock.
        let upstream = Arc::new(upstream_ids(&activity_ids).await);

        // Per-fetch counters only; the governor owns dispatch pacing.
        let counter = Arc::new(DispatchCounter::new());

        // Buffered parallel fetch; the governor paces dispatch across all tasks.
        let downloads = stream::iter(activity_ids)
            .map(|id| {
                let session = &self.session;
                let counter = Arc::clone(&counter);
                let completed = Arc::clone(&completed);
                let total_bytes = Arc::clone(&total_bytes);
                let callback = on_progress.clone();
                let start_time = start;
                let upstream = Arc::clone(&upstream);
                let wide_ids = Arc::clone(&wide_ids);
                let wide_bytes = Arc::clone(&wide_bytes);
                let unauthorized = Arc::clone(&unauthorized);
                let outstanding = Arc::clone(&outstanding);

                async move {
                    if download_abort_requested(run)
                        || unauthorized.load(Ordering::Acquire)
                        || !signed_in()
                    {
                        return None;
                    }
                    // The permit travels with the parsed result until storage
                    // finishes, so a stalled store also bounds new requests.
                    let permit = outstanding.acquire_owned().await.ok()?;
                    // Hold this request back while a screen is waiting for one
                    // of its own. Checked per request rather than once, because
                    // the tap lands in the middle of the pass.
                    wait_out_interactive_runs(run).await;
                    if download_abort_requested(run)
                        || download_cancelled(run)
                        || unauthorized.load(Ordering::Acquire)
                        || !signed_in()
                    {
                        return None;
                    }
                    // Transport paces every dispatch through the shared choke
                    // point, so this only numbers them for the log.
                    let dispatch_num = counter.next_dispatch_number();
                    let dispatch_time = start_time.elapsed();

                    let wide = wide_ids.contains(&id);
                    let named = crate::persistence::origin::upstream_or_key(
                        &id,
                        upstream.get(&id).map(String::as_str),
                    );
                    let result = Self::fetch_single_track(session, &id, named, wide, lane).await;
                    if result.error.as_deref() == Some("unauthorized") {
                        unauthorized.store(true, Ordering::Release);
                    }
                    if download_abort_requested(run) || download_cancelled(run) {
                        return None;
                    }
                    if wide {
                        wide_bytes.fetch_add(result.body_bytes, Ordering::Relaxed);
                    }

                    // Track progress
                    let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                    // Update global progress for FFI polling
                    increment_run_download_progress(run);
                    let bytes = result.body_bytes;
                    total_bytes.fetch_add(bytes, Ordering::Relaxed);
                    let complete_time = start_time.elapsed();

                    // Calculate effective dispatch rate
                    let dispatch_rate = if dispatch_time.as_secs_f64() > 0.0 {
                        dispatch_num as f64 / dispatch_time.as_secs_f64()
                    } else {
                        0.0
                    };

                    // Log progress at key milestones (every 10 activities or first/last)
                    if done == 1 || done == total || done.is_multiple_of(10) {
                        info!(
                            "[RUST: fetch_activity_maps] Progress {}/{} | dispatched@{:.2}s (#{} @ {:.1}/s) | done@{:.2}s | {}KB",
                            done,
                            total,
                            dispatch_time.as_secs_f64(),
                            dispatch_num,
                            dispatch_rate,
                            complete_time.as_secs_f64(),
                            bytes / 1024
                        );
                    }

                    if let Some(ref cb) = callback {
                        cb(done, total);
                    }

                    Some((result, permit))
                }
            })
            .buffer_unordered(MAX_CONCURRENCY)
            .for_each(|result| {
                let on_result = &on_result;
                let successes = &successes;
                let failures = &failures;
                async move {
                    let Some((result, permit)) = result else {
                        return;
                    };
                    if download_abort_requested(run) || !signed_in() {
                        return;
                    }
                    if result.success {
                        successes.fetch_add(1, Ordering::Relaxed);
                    } else {
                        failures.fetch_add(1, Ordering::Relaxed);
                    }
                    on_result(result, permit);
                }
            });
        if let Some(abort_notify) = abort_notify {
            let cancelled = abort_notify.notified();
            futures::pin_mut!(downloads, cancelled);
            let _ = futures::future::select(downloads, cancelled).await;
        } else {
            downloads.await;
        }

        let elapsed = start.elapsed();
        let success_count = successes.load(Ordering::Relaxed);
        let error_count = failures.load(Ordering::Relaxed);
        let rate = total as f64 / elapsed.as_secs_f64();
        let total_kb = total_bytes.load(Ordering::Relaxed) / 1024;

        info!(
            "[RUST: fetch_activity_maps] Complete: {}/{} success ({} errors) in {:.2}s ({:.1} req/s, {}KB) ({} ms)",
            success_count,
            total,
            error_count,
            elapsed.as_secs_f64(),
            rate,
            total_kb,
            elapsed_ms(start)
        );

        info!(
            "[RUST: PERF] Throughput: {:.1} req/s, {:.1} KB/s",
            rate,
            total_kb as f64 / elapsed.as_secs_f64()
        );

        // What the widening cost, named rather than folded into the total:
        // a sync that silently multiplied is the failure this guards against.
        info!(
            "[RUST: fetch_activity_maps] Widened {}/{} activities for {}KB of the {}KB downloaded",
            wide_ids.len().min(total as usize),
            total,
            wide_bytes.load(Ordering::Relaxed) / 1024,
            total_kb
        );
    }

    /// One activity's track. Transport owns pacing, retry, `Retry-After` and
    /// 401 classification, so this is request, decode, reduce to one index
    /// space.
    /// `wide` asks for every series the app can use rather than the three the
    /// track needs. It is true only for an activity inside the stream
    /// retention window: outside it the prune deletes the extra series the
    /// same second they land, so the bytes buy nothing.
    /// `activity_id` is the local key the result is filed under, `upstream`
    /// the intervals.icu id the URL names. Equal for every row an older build
    /// stored, and the whole point of the column is that they stop being.
    pub(super) async fn fetch_single_track(
        source: &impl Source,
        activity_id: &str,
        upstream: &str,
        wide: bool,
        lane: Lane,
    ) -> ActivityMapResult {
        let req_start = Instant::now();

        let failed = |error: String| ActivityMapResult {
            activity_id: activity_id.to_string(),
            latlngs: None,
            elevations: None,
            elevation_corrected: false,
            body_bytes: 0,
            streams: Vec::new(),
            times: Vec::new(),
            success: false,
            error: Some(error),
        };

        let types = if wide {
            crate::net::intervals::endpoints::DEFAULT_STREAM_TYPES
        } else {
            crate::net::intervals::endpoints::TRACK_STREAM_TYPES
        };
        let bytes = match source.streams_bytes(upstream, types, lane.into()).await {
            Ok(b) => b,
            // Unauthorized is worth naming: it means the whole batch will fail
            // the same way, and the sync service turns it into a re-login.
            Err(NetError::Unauthorized) => return failed("unauthorized".to_string()),
            Err(e) => return failed(e.to_string()),
        };
        decode_track_body(activity_id, &bytes, wide, req_start, failed)
    }
}

/// Decode one streams response into a track, reduced to the one index space
/// the track is stored in. Shared by the bulk fetch and the first-use step, so
/// the two cannot differ on what a usable response is.
pub(crate) fn track_from_streams_body(
    activity_id: &str,
    bytes: &[u8],
    wide: bool,
) -> ActivityMapResult {
    let failed = |error: String| ActivityMapResult {
        activity_id: activity_id.to_string(),
        latlngs: None,
        elevations: None,
        elevation_corrected: false,
        body_bytes: 0,
        streams: Vec::new(),
        times: Vec::new(),
        success: false,
        error: Some(error),
    };
    decode_track_body(activity_id, bytes, wide, Instant::now(), failed)
}

fn decode_track_body(
    activity_id: &str,
    bytes: &[u8],
    wide: bool,
    req_start: Instant,
    failed: impl Fn(String) -> ActivityMapResult,
) -> ActivityMapResult {
    let body_size = bytes.len();

    let json_start = Instant::now();
    let raw: Vec<StreamDto> = match serde_json::from_slice(bytes) {
        Ok(d) => d,
        Err(e) => return failed(format!("JSON parse error: {}", e)),
    };
    track_from_decoded(
        activity_id,
        raw,
        wide,
        body_size,
        req_start,
        json_start,
        failed,
    )
}

/// The track of streams a caller already holds decoded, reduced to the same
/// index space as a response body. A decoded file has no body to parse, so
/// this skips the serialise and parse a round trip through JSON would cost.
pub(crate) fn track_from_streams(
    activity_id: &str,
    raw: Vec<StreamDto>,
    wide: bool,
) -> ActivityMapResult {
    let failed = |error: String| ActivityMapResult {
        activity_id: activity_id.to_string(),
        latlngs: None,
        elevations: None,
        elevation_corrected: false,
        body_bytes: 0,
        streams: Vec::new(),
        times: Vec::new(),
        success: false,
        error: Some(error),
    };
    let now = Instant::now();
    track_from_decoded(activity_id, raw, wide, 0, now, now, failed)
}

fn track_from_decoded(
    activity_id: &str,
    raw: Vec<StreamDto>,
    wide: bool,
    body_size: usize,
    req_start: Instant,
    json_start: Instant,
    failed: impl Fn(String) -> ActivityMapResult,
) -> ActivityMapResult {
    let body_elapsed = json_start.duration_since(req_start);
    // Taken before `parse_streams` consumes the response, and only when
    // the fetch was widened: a narrow one carries nothing to store.
    let streams = if wide {
        crate::net::types::storable_series(&raw)
    } else {
        Vec::new()
    };
    let parsed = parse_streams(raw);
    let json_elapsed = json_start.elapsed();

    // A latlng series that disagrees with itself has no trustworthy index
    // space, and every stored section index addresses that space.
    if parsed.misaligned.iter().any(|m| m.series == "latlng") {
        return failed("latlng misaligned".to_string());
    }

    let point_count = parsed.latlng.len();
    // Altitude rides the latlng mask, so a length that still disagrees
    // means the series was never in this index space. Drop the elevation
    // and keep the track rather than losing the activity.
    let altitude_aligned = parsed.altitude.len() == point_count
        && !parsed
            .misaligned
            .iter()
            .any(|m| m.series == "altitude" || m.series == "fixed_altitude");
    let elevations = if altitude_aligned && point_count > 0 {
        Some(
            parsed
                .altitude
                .iter()
                .map(|e| e.is_finite().then_some(*e))
                .collect(),
        )
    } else {
        None
    };

    debug!(
        "[Fetch {}] body={:?}({:.1}KB) json={:?} total={:?} points={} elevation={}",
        activity_id,
        body_elapsed,
        body_size as f64 / 1024.0,
        json_elapsed,
        req_start.elapsed(),
        point_count,
        elevations.is_some()
    );

    // Taken from the same parse as the coordinates, so it needs no second
    // request and is already in the track's index space. Both asks carry
    // `time`, so a narrow fetch no longer leaves the section maths owing a
    // `time,latlng` request either.
    let times = crate::net::types::track_times(&parsed);

    ActivityMapResult {
        activity_id: activity_id.to_string(),
        latlngs: Some(parsed.latlng),
        elevation_corrected: elevations.is_some() && parsed.altitude_is_fixed,
        elevations,
        body_bytes: body_size as u32,
        streams,
        times,
        success: true,
        error: None,
    }
}
