use super::*;

/// Whether the server's answer ends the wait for a body rather than failing
/// it: the resource does not exist or is gone, and asking again will not
/// change that.
pub(super) fn is_permanently_unavailable(error: &NetError) -> bool {
    matches!(error, NetError::Http { status, .. } if matches!(*status, 404 | 410))
}

/// The bodies the server has answered 404 or 410 for, by install.
///
/// Nothing is stored for an absent body, so without this every sync would ask
/// for it again for as long as the activity is among the newest. It is kept
/// for the life of the process, which bounds the repeat to one probe per
/// launch, and a wipe moves the install so a new library starts clean.
pub(super) static KNOWN_ABSENT_BODIES: LazyLock<Mutex<HashSet<AbsentBody>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));

pub(super) type AbsentBody = (u64, String, &'static str);

pub(super) fn is_known_absent(install: u64, activity_id: &str, kind: &'static str) -> bool {
    KNOWN_ABSENT_BODIES
        .lock_recover()
        .contains(&(install, activity_id.to_string(), kind))
}

pub(super) fn note_known_absent(install: u64, activity_id: &str, kind: &'static str) {
    KNOWN_ABSENT_BODIES
        .lock_recover()
        .insert((install, activity_id.to_string(), kind));
}

/// Bring each of the newest activities to what opens with no network: the
/// detail body, the detail streams (which carry the track) and the intervals.
///
/// Runs inside the first-use step, once the rows have landed and before the
/// window behind them or any bulk request, so an athlete
/// who loses the connection right after the first screen can open any of the
/// five. What each activity lacks is derived from SQLite, so a pass cut short
/// resumes on what is still owed. The detail and interval bodies of all five
/// come in one bulk request, and only what its answer leaves unsettled is
/// asked for one activity at a time. A successful empty body is stored and
/// counts as ready; a 404 or 410 ends that body's wait and stores nothing. Any
/// other failure leaves the activity's other bodies to be fetched and fails
/// the step, so the next sync asks again.
pub(crate) async fn ready_newest_activities(
    install: u64,
    source: &impl Source,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    let _download_slot = crate::net::tracks::queue::claim_interactive_download();
    let owed = crate::persistence::with_persistent_engine_blocking_for(install, |engine| {
        engine.newest_activities_owing_bodies(
            FIRST_USE_ACTIVITIES as usize,
            detail_stream_types_key(),
        )
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("first-use queue read failed", &e))?;

    // A copy beside its claiming row is settled before anything is asked of
    // the server for it.
    let mut owed = owed;
    let mut kept = Vec::with_capacity(owed.len());
    for gap in owed.drain(..) {
        if !settle_server_keyed_copy(install, &gap.activity_id).await? {
            kept.push(gap);
        }
    }
    let owed = kept;

    // Detail and interval bodies for all of them in one bulk request; the
    // streams have no bulk form and are asked for one activity at a time.
    let mut wanted: Vec<String> = Vec::new();
    for gap in &owed {
        let id = &gap.activity_id;
        if (gap.detail && !is_known_absent(install, id, "detail"))
            || (gap.intervals && !is_known_absent(install, id, "intervals"))
        {
            wanted.push(id.clone());
        }
    }
    let mut last_error: Option<NetError> = None;
    let mut unsettled: Vec<UnsettledBodies> = Vec::new();
    if !wanted.is_empty() && !cancelled() {
        let pairs = upstream_pairs(install, wanted).await?;
        let pass =
            fetch_bodies_in_bulk(install, source, &pairs, SYNC_REQUEST, cancelled, &|_| {}).await?;
        last_error = pass.error;
        unsettled = pass.unsettled;
    }

    for gap in owed {
        if cancelled() {
            return Ok(());
        }
        let Some(upstream) = upstream_id(install, &gap.activity_id).await else {
            continue;
        };
        // What the bulk answer settled is not asked again, and what it left is
        // asked for one body at a time, as the single endpoints answer it.
        let mut gap = gap;
        let left = unsettled.iter().find(|u| u.activity_id == gap.activity_id);
        gap.detail &= left.is_some_and(|u| !u.detail_stored);
        gap.intervals &= left.is_some();
        match ready_activity(install, source, &gap, &upstream, SYNC_REQUEST).await {
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if e.is_refusal() => return Err(e),
            Err(e) => last_error = Some(e),
            Ok(()) => {}
        }
    }
    match last_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Remove `activity_id` when it is a trackless copy keyed by the server's id
/// beside the row that claims that id, and answer whether it went.
pub(super) async fn settle_server_keyed_copy(
    install: u64,
    activity_id: &str,
) -> Result<bool, NetError> {
    let id = activity_id.to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.settle_server_keyed_copy(&id)
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("server-keyed copy settle failed", &e))
}

/// Fetch and store the 42-day pace curve of a run or swim's family, so the
/// critical speed snapshot that curve writes exists before a push reads it.
///
/// A sport that reads no pace curve asks nothing.
pub(crate) async fn ready_pace_curve(
    install: u64,
    source: &impl Source,
    sport_type: &str,
) -> Result<(), NetError> {
    let family = if crate::sport::is_running(sport_type) {
        "Run"
    } else if crate::sport::is_swimming(sport_type) {
        "Swim"
    } else {
        return Ok(());
    };
    super::process::pace_curve_job(
        install,
        source,
        family.to_string(),
        crate::persistence::fitness::derivations::pooled::SYNC_PACE_WINDOW_DAYS,
        false,
    )
    .await
}

/// Fetch and store what one activity still lacks for a screen that opens with
/// no network, as `gap` names it: the detail body, the detail streams (which
/// carry the track) and the intervals.
///
/// The newest-activities pass and the push both bring an activity to that
/// state, and both go through here so the library each leaves is the same.
/// A 404 or 410 ends that body's wait and stores nothing. Every other body is
/// still fetched when one fails, and the answer is the last failure, or
/// `Unauthorized` as soon as one is refused.
pub(crate) async fn ready_activity(
    install: u64,
    source: &impl Source,
    gap: &crate::persistence::BodiesOwed,
    upstream: &str,
    dispatch: impl Into<Dispatch>,
) -> Result<(), NetError> {
    let dispatch = dispatch.into();
    let id = gap.activity_id.clone();
    // A copy keyed by the server's id beside the row that claims it cannot
    // take a track: the claiming row holds the id the track would carry.
    if settle_server_keyed_copy(install, &id).await? {
        return Ok(());
    }
    let mut outcomes: Vec<Result<(), NetError>> = Vec::new();
    let absent = |kind: &'static str| is_known_absent(install, &id, kind);
    let mut kinds: Vec<&'static str> = Vec::new();
    if gap.detail && !absent("detail") {
        kinds.push("detail");
        outcomes.push(ready_detail_body(install, source, &id, upstream, dispatch).await);
    }
    if gap.streams && !absent("streams") {
        kinds.push("streams");
        let fetched = source
            .streams_body(upstream, detail_stream_types_key(), dispatch)
            .await;
        outcomes.push(match fetched {
            Ok(body) => {
                // The track is stored before the body, so a pass cut short
                // between the two leaves the body owed and the next sync
                // fetches both again.
                match ingest_first_use_track(install, &id, &gap.sport_type, &body) {
                    Ok(()) => {
                        let id = id.clone();
                        store_body_or_fail(install, "streams", id.clone(), move |engine| {
                            engine.set_stream_body(&id, detail_stream_types_key(), &body)
                        })
                        .await
                    }
                    Err(e) => Err(e),
                }
            }
            Err(e) => Err(e),
        });
    }
    if gap.track {
        // The body is held, so no request is made: ingest it so the track
        // does not depend on the raw body cache keeping it.
        kinds.push("track");
        let held = {
            let id = id.clone();
            crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
                engine.get_stream_body(&id, detail_stream_types_key())
            })
            .await
        };
        outcomes.push(match held {
            Some(Ok(Some(body))) => ingest_first_use_track(install, &id, &gap.sport_type, &body),
            Some(Ok(None)) => Ok(()),
            Some(Err(e)) => Err(NetError::storage("first-use stream body read failed", &e)),
            None => Err(NetError::EngineClosed),
        });
    }
    if gap.intervals && !absent("intervals") {
        kinds.push("intervals");
        let fetched = source.intervals_body(upstream, dispatch).await;
        outcomes.push(match fetched {
            Ok(body) => {
                let id = id.clone();
                store_body_or_fail(install, "intervals", id.clone(), move |engine| {
                    engine.set_interval_body(&id, &body)
                })
                .await
            }
            Err(e) => Err(e),
        });
    }
    let mut last_error: Option<NetError> = None;
    let mut activity_fault: Option<String> = None;
    for (kind, outcome) in kinds.into_iter().zip(outcomes) {
        match outcome {
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if is_permanently_unavailable(&e) => note_known_absent(install, &id, kind),
            Err(NetError::Http { status: 403, .. }) => withhold_body(install, &id, kind).await,
            Err(e) if is_activity_fault(&e) => {
                activity_fault.get_or_insert_with(|| format!("{kind}: {e}"));
            }
            Err(e) => last_error = Some(e),
            Ok(()) => {}
        }
    }
    // The fault is kept against the activity and does not fail the caller's
    // run. A failure of the run's own, the network or a refusal, says nothing
    // about whether the activity readied, so it leaves the mark as it was.
    match (&activity_fault, &last_error) {
        (Some(message), _) => note_activity_fault(install, &id, message).await,
        (None, None) => clear_activity_fault(install, &id).await,
        (None, Some(_)) => {}
    }
    match last_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Record a 403 for one body of one activity as that activity's own. The
/// series join the store the stream backfill reads, so neither asks again
/// until the activity's version moves or the athlete asks. The detail and
/// interval bodies stop for the life of the process, as a 404 does.
async fn withhold_body(install: u64, activity_id: &str, kind: &'static str) {
    log::info!("[Sync] {activity_id} {kind} withheld by upstream (403)");
    if kind != "streams" {
        note_known_absent(install, activity_id, kind);
        return;
    }
    let id = activity_id.to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        if let Err(e) = engine.withhold_stream_backfill(&id) {
            log::warn!("[Sync] withholding streams of {id} failed: {e}");
        }
    })
    .await;
}

/// Whether a failure readying one activity belongs to that activity.
///
/// A body that will not decode, or a track or body the engine will not store,
/// fails the same way on every attempt for that activity and for no other, so
/// it is shown on the activity and the run goes on. The network, a refusal, a
/// full disk and a closed engine speak for the whole run and stay its failure.
pub(super) fn is_activity_fault(error: &NetError) -> bool {
    matches!(error, NetError::Storage(_) | NetError::Decode(_))
}

/// Keep `message` as the activity's failure, replacing the one before.
pub(super) async fn note_activity_fault(install: u64, activity_id: &str, message: &str) {
    log::warn!("[Sync] {activity_id} could not be readied: {message}");
    let id = activity_id.to_string();
    let message = message.to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        crate::persistence::activity_sync_failures::record(
            &engine.db,
            &id,
            &message,
            crate::persistence::attempts::now_ms(),
        );
    })
    .await;
}

/// Drop the activity's failure: it readied cleanly.
pub(super) async fn clear_activity_fault(install: u64, activity_id: &str) {
    let id = activity_id.to_string();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        crate::persistence::activity_sync_failures::clear(&engine.db, &id);
    })
    .await;
}

/// Bring one activity to a screen that opens with no network, fetching what
/// [`PersistentEngine::activity_owing_bodies`] says it lacks, and answer
/// whether it lacks nothing afterwards.
///
/// The push that names a ride stores its detail and track, and where it does
/// not also ready the streams and intervals, the app's own task finishes the
/// ride through here rather than leaving it to the next sync. An activity that
/// owes nothing asks nothing, so a push that already readied it costs one read.
/// A body that fails stays owed for the sync to ask again. A refused
/// credential, a refusal to wait and a lost connection speak for every request
/// behind this one, so they are the answer and a walk over many stops there.
pub(crate) async fn ready_owed_activity(
    install: u64,
    source: &impl Source,
    activity_id: &str,
) -> Result<bool, NetError> {
    let owed = |id: String| async move {
        crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
            engine.activity_owing_bodies(&id, detail_stream_types_key())
        })
        .await
        .ok_or(NetError::EngineClosed)?
        .map_err(|e| NetError::storage("owed bodies read failed", &e))
    };
    let Some(gap) = owed(activity_id.to_string()).await? else {
        clear_activity_fault(install, activity_id).await;
        return Ok(true);
    };
    let Some(upstream) = upstream_id(install, activity_id).await else {
        return Ok(false);
    };
    match ready_activity(install, source, &gap, &upstream, Lane::Interactive).await {
        Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
        Err(e) if e.is_refusal() || e.is_connectivity() => return Err(e),
        Err(e) => log::warn!("[Sync] {activity_id} still owes part of its bodies: {e}"),
        Ok(()) => {}
    }
    if gap.streams || gap.track {
        // The track the streams carry replaces the narrow one, so the index
        // is taken again over what landed. Idempotent, and an activity with
        // no track has nothing to index.
        let id = activity_id.to_string();
        let indexed = crate::runtime::ASYNC_RUNTIME
            .spawn_blocking(move || crate::net::tracks::run::index_stored_track(install, &id))
            .await;
        if let Ok(Err(e)) = indexed {
            log::warn!("[Sync] {activity_id} was readied but not indexed: {e}");
        }
    }
    Ok(owed(activity_id.to_string()).await?.is_none())
}

/// Store the track, time series and stream series a fetched streams body
/// carries, and attach the activity to the catalogue, so the activity opens
/// with its map and processed detail without the bulk GPS job.
///
/// The raw body cache evicts, so it cannot be where the only copy of the
/// coordinates lives. A body with no track (an indoor ride, one too short to
/// be a line) is a final answer and succeeds with nothing stored; a body that
/// does not decode fails, so the next sync asks again.
pub(super) fn ingest_first_use_track(
    install: u64,
    activity_id: &str,
    sport_type: &str,
    body: &str,
) -> Result<(), NetError> {
    let result =
        crate::net::tracks::fetcher::track_from_streams_body(activity_id, body.as_bytes(), true);
    let coords = match crate::net::tracks::run::usable_track(&result) {
        Ok(coords) => coords,
        Err(refusal) if crate::net::tracks::run::counts_as_failure(&refusal) => {
            return Err(NetError::Storage(format!(
                "first-use streams for {activity_id} did not decode: {refusal:?}"
            )));
        }
        Err(_) => return Ok(()),
    };
    match crate::net::tracks::run::store_track(
        install,
        activity_id,
        coords,
        crate::persistence::ElevationSeries::Device,
        sport_type.to_string(),
        &result.streams,
        &result.times,
        true,
    ) {
        Some((true, _, _)) => Ok(()),
        Some((false, _, _)) => Err(NetError::Storage(format!(
            "first-use track for {activity_id} was not stored"
        ))),
        None => Err(NetError::EngineClosed),
    }
}

/// Fetch and store one activity's detail body, replacing the list row.
pub(super) async fn ready_detail_body(
    install: u64,
    source: &impl Source,
    activity_id: &str,
    upstream: &str,
    dispatch: Dispatch,
) -> Result<(), NetError> {
    let body = source.activity_body(upstream, dispatch).await?;
    let Some(date) = detail_body_date(&body) else {
        return Ok(());
    };
    let id = activity_id.to_string();
    store_body_or_fail(install, "activity_detail", id.clone(), move |engine| {
        engine.store_activity_detail_body(&id, date, &body)
    })
    .await
}

/// The start of an activity's detail body as epoch seconds, or `None` when the
/// body carries no date that parses.
pub(super) fn detail_body_date(body: &str) -> Option<i64> {
    #[derive(serde::Deserialize)]
    struct DetailDate {
        #[serde(default)]
        start_date_local: Option<serde_json::Value>,
    }
    let date = serde_json::from_str::<DetailDate>(body)
        .ok()?
        .start_date_local?;
    start_date_to_timestamp(Some(date.as_str()?))
}

/// How many of the newest owed days the collapsed case asks for on its own,
/// before the spanning window behind it.
///
/// Counted in owed days rather than calendar days or activities, because the
/// census answers in distinct dates: ten of them is ten to twenty activities
/// for someone who rides most days, and reaches further back for someone who
/// rides monthly. Either way the feed has cards from the first request instead
/// of waiting out the whole span.
pub(super) const HEAD_OWED_DAYS: usize = 10;

/// The head has to fit inside what the collapse holds, or the index below it
/// walks off the front. Both are compile-time, so this is caught at build time
/// rather than by a runtime branch no test could ever reach.
const _: () = assert!(HEAD_OWED_DAYS < MAX_OWED_WINDOWS);

/// Past this many separate windows, ask for one spanning window instead.
///
/// A library with holes scattered through the year would otherwise be one
/// request per hole, and the request that replaces them is the one the sync
/// made before the census existed. So the scattered case is never worse than
/// today by more than this many requests.
pub(super) const MAX_OWED_WINDOWS: usize = 30;

/// The span in days at or below which a window whose request did not come back
/// is not asked again in halves.
///
/// At a few hundred bytes a day a month of activities is a few kilobytes, so a
/// request that fails over a span this short is the link failing on its own,
/// not the size of the answer.
pub(super) const WINDOW_SPLIT_FLOOR_DAYS: i64 = 31;

fn window_span(window: &ActivityWindow) -> Option<(chrono::NaiveDate, chrono::NaiveDate)> {
    let oldest = chrono::NaiveDate::parse_from_str(&window.range.0, "%Y-%m-%d").ok()?;
    let newest = chrono::NaiveDate::parse_from_str(&window.range.1, "%Y-%m-%d").ok()?;
    (oldest <= newest).then_some((oldest, newest))
}

fn window_between(
    parent: &ActivityWindow,
    oldest: chrono::NaiveDate,
    newest: chrono::NaiveDate,
) -> ActivityWindow {
    ActivityWindow {
        range: (oldest.to_string(), newest.to_string()),
        eligible_ids: parent.eligible_ids.clone(),
    }
}

/// The two halves of a window longer than [`WINDOW_SPLIT_FLOOR_DAYS`], newer
/// first, sharing the middle day. `None` for a window at or under the floor
/// or whose dates do not parse.
pub(super) fn split_window(window: &ActivityWindow) -> Option<(ActivityWindow, ActivityWindow)> {
    let (oldest, newest) = window_span(window)?;
    let days = (newest - oldest).num_days();
    if days <= WINDOW_SPLIT_FLOOR_DAYS {
        return None;
    }
    let middle = oldest + chrono::Duration::days(days / 2);
    Some((
        window_between(window, middle, newest),
        window_between(window, oldest, middle),
    ))
}

/// The newest `days` of a window longer than that and the rest, which shares
/// the cut day. `None` when the window is no longer than `days` or its dates
/// do not parse.
pub(super) fn cut_window(
    window: &ActivityWindow,
    days: i64,
) -> Option<(ActivityWindow, ActivityWindow)> {
    let (oldest, newest) = window_span(window)?;
    if days <= 0 || (newest - oldest).num_days() <= days {
        return None;
    }
    let cut = newest - chrono::Duration::days(days);
    Some((
        window_between(window, cut, newest),
        window_between(window, oldest, cut),
    ))
}

/// The span of a window in days, when its dates parse.
pub(super) fn window_days(window: &ActivityWindow) -> Option<i64> {
    window_span(window).map(|(oldest, newest)| (newest - oldest).num_days())
}

/// Group owed days into the fewest windows that cover them, newest first.
///
/// One window per run of consecutive days: an unchanged library asks for
/// nothing, one new ride is a one-day window, and a fresh install is the one
/// window it is today. Days arrive ascending and as `YYYY-MM-DD`; a day that
/// does not parse is its own window rather than being dropped, since the
/// alternative is not downloading it at all.
///
/// The runs come back newest first because the sync walks them in order and
/// the feed reads newest first. Ascending, a fresh install spent its first
/// minutes downloading the oldest end of the 90 days while the top of the
/// feed, which is what the athlete is looking at, filled last.
pub(super) fn owed_runs(days: &[String]) -> Vec<(String, String)> {
    let mut runs: Vec<(String, String)> = Vec::new();
    let mut last: Option<chrono::NaiveDate> = None;
    for day in days {
        let parsed = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok();
        let continues = match (parsed, last) {
            (Some(today), Some(previous)) => today == previous + chrono::Duration::days(1),
            _ => false,
        };
        match runs.last_mut() {
            Some(run) if continues => run.1 = day.clone(),
            _ => runs.push((day.clone(), day.clone())),
        }
        last = parsed;
    }
    runs.reverse();
    runs
}

pub(super) fn owed_windows(days: &[String]) -> Vec<(String, String)> {
    let runs = owed_runs(days);
    if runs.len() > MAX_OWED_WINDOWS {
        // The collapse keeps a head. One spanning window meant nothing at all
        // landed until the whole span did, which on a fresh install is the
        // ninety days: a feed of download icons and a zero summary card for as
        // long as that took. The newest owed days come first as their own
        // window, so the feed has cards after the first request, and the rest
        // follows behind it.
        let newest = runs.first().expect("checked non-empty").1.clone();
        let oldest = runs.last().expect("checked non-empty").0.clone();
        let head_start = days[days.len() - HEAD_OWED_DAYS].clone();
        // The remainder ends where the head begins rather than the day before
        // it: one overlapping day costs nothing, and stepping back a day would
        // have to know the calendar to do it.
        return vec![(head_start.clone(), newest), (oldest, head_start)];
    }
    runs
}

/// What a window sync did with the page it asked for. A job that was cancelled
/// wrote nothing, so its caller owes a terminal state that does not read as a
/// success.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum WindowOutcome {
    Stored,
    /// The window was asked for and the server held nothing in it. The job
    /// did what it was asked, so it is not an abandonment, but no row was
    /// written and nothing reads differently for it: a repair sweep and an
    /// announcement both cost every reader its whole range for no change.
    Empty,
    Abandoned,
}

/// Persist one date window of activities. The default sync covers 90 days; the
/// feed asks for older windows as the reader scrolls past it.
#[cfg(test)]
pub(super) async fn sync_activity_window(
    install: u64,
    source: &impl Source,
    oldest: &str,
    newest: &str,
    limit: Option<u32>,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<WindowOutcome, NetError> {
    let window = ActivityWindow {
        range: (oldest.to_string(), newest.to_string()),
        eligible_ids: None,
    };
    sync_planned_activity_window(install, source, &window, limit, LIBRARY_HISTORY, cancelled).await
}

pub(super) async fn sync_planned_activity_window(
    install: u64,
    source: &impl Source,
    window: &ActivityWindow,
    limit: Option<u32>,
    dispatch: Dispatch,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<WindowOutcome, NetError> {
    if cancelled() {
        return Ok(WindowOutcome::Abandoned);
    }
    let items = source
        .activities(&window.range.0, &window.range.1, true, limit, dispatch)
        .await?;
    if items.is_empty() {
        return Ok(WindowOutcome::Empty);
    }
    // The cancel is soft, so the page in flight was allowed to finish, but
    // writing it is not part of that bargain: the state machine moved to
    // Paused when the athlete stopped the sync, and rows landing after that
    // is what makes the UI lie.
    if cancelled() {
        return Ok(WindowOutcome::Abandoned);
    }
    let items: Vec<_> = items
        .into_iter()
        .filter(|(record, _)| {
            window
                .eligible_ids
                .as_ref()
                .is_none_or(|ids| ids.contains(&record.id))
        })
        .collect();
    if items.is_empty() {
        return Ok(WindowOutcome::Empty);
    }

    // The server names the activity by its own id; the row it belongs to is
    // keyed by ours. They are equal for every row an older build stored, so
    // an id nothing claims stays the key it arrived as. Matching on the
    // column instead is what stops an activity the device minted and later
    // uploaded from being stored a second time.
    let named: Vec<String> = items.iter().map(|(record, _)| record.id.clone()).collect();
    // A lookup that failed reads the same as an id no row claims, so the page
    // is not written at all: storing it under the server's key is what puts a
    // ride the device uploaded into the feed twice.
    let local = crate::persistence::with_persistent_engine_blocking(move |engine| {
        engine.local_ids_for_intervals_ids(&named)
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("activity id reconcile failed", &e))?;

    let mut bodies = Vec::with_capacity(items.len());
    let mut metrics = Vec::with_capacity(items.len());
    // The activities that moved the accepted eFTP, which the fitness plot
    // marks. Only a non-zero delta is a change: an activity that merely
    // produced an estimate did not move anything.
    let mut eftp_changes: Vec<(String, i64, f64, f64, String)> = Vec::new();
    // The census names activities by the server's id, and the loop below
    // rewrites `record.id` to the local key, so the mark is taken before that.
    // Only rows that are actually written are marked: one skipped for a missing
    // start date was not stored and does not cover anything.
    let mut fetched: Vec<String> = Vec::with_capacity(items.len());
    for (mut record, body) in items {
        let Some(date) = start_date_to_timestamp(record.start_date_local.as_deref()) else {
            // Without a start time the row cannot be windowed or ordered, and
            // a fabricated one would sort into the wrong week.
            continue;
        };
        fetched.push(record.id.clone());
        if let Some(key) = local.get(&record.id) {
            record.id = key.clone();
        }
        if let Some((eftp, delta)) = crate::persistence::fitness::derivations::eftp_step_from_fields(
            record.activity_type.as_deref(),
            record.icu_rolling_ftp,
            record.icu_rolling_ftp_delta,
        ) {
            eftp_changes.push((
                record.id.clone(),
                date,
                eftp,
                delta,
                record.name.clone().unwrap_or_default(),
            ));
        }
        bodies.push((record.id.clone(), date, body));
        metrics.push(activity_metrics_row(record, date));
    }

    let owner = source.account().to_string();
    let run_key = crate::net::sync::SYNC_SERVICE.run_key();
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        let stored = engine.store_synced_activity_bodies_in_run(
            &owner,
            &bodies,
            &fetched,
            metrics,
            run_key.as_ref(),
        )?;
        crate::net::sync::SYNC_SERVICE.note_bodies_stored(&stored);
        let ambiguous = stored.ambiguous;
        if ambiguous > 0 {
            log::info!(
                "[Sync] {ambiguous} activities matched several stored rides and were stored on their own"
            );
        }
        for (id, date, eftp, delta, name) in &eftp_changes {
            if let Err(e) = engine.set_eftp_change(id, *date, *eftp, *delta, name) {
                log::warn!("[Sync] eFTP marker write failed for {id}: {e}");
            }
        }
        Ok::<(), rusqlite::Error>(())
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("activity body upsert failed", &e))?;
    Ok(WindowOutcome::Stored)
}
