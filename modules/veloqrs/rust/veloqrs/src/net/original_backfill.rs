//! Keeps the original file of every activity synced from intervals.icu.
//!
//! The parsed streams are rounded and partial, so the file the athlete
//! uploaded is the only exact record of a ride. This pass asks
//! `GET /activity/{id}/file` for each activity linked to intervals.icu that
//! holds no original, and keeps what comes back through
//! [`keep_served`](crate::persistence::originals::keep_served) under the
//! source `intervals`. An activity the server holds no file for answers 404 and
//! is recorded in `original_absent`, so it is asked once.
//!
//! The queue is derived, never stored: the activities that hold no original and
//! no absence mark. A 403 is recorded as withheld in `original_backfill`, and an
//! error about the one activity or a file that will not store is counted there,
//! so neither is asked for ahead of every older file on each pass. A new census
//! version or the athlete's Try again puts them back. A connection failure or a
//! refusal leaves the activity unmarked, so the next pass asks again. A 401 or a
//! refusal ends the pass rather than spending the library on rejected requests.
//!
//! A corrected activity's climb is read from its file, so those are asked for
//! first and settled as they land (see
//! [`recorded_climbs`](crate::persistence::recorded_climbs)).
//!
//! The pass starts with no ask at any size. Each file is requested as an
//! original file, which the governor counts against the backfill's day share
//! and against a tenth of it, so the files cannot spend the share the other
//! downloads draw on. When that tenth is spent the pass waits for the reset,
//! and only the athlete's stop holds it besides.

use crate::net::LiveSource;
use crate::net::governor::{Dispatch, Intent, Lane};
use crate::net::source::Source;
use crate::net::stream_backfill::SeriesPermission;
use crate::net::transport::{FailedAsk, NetError};
use crate::persistence::attempts::now_ms;
use crate::persistence::job_runs::{
    BackgroundJob, FfiRunEnd, JobRun, RunItem, RunItemRole, RunOutcome, record_job_run_items,
};
use crate::persistence::originals::{
    OwedOriginal, count_original_attempt, format_of, keep_served, mark_original_absent,
    originals_owed, originals_owed_count, withhold_original,
};
use crate::persistence::recorded_climbs::{self, OwedClimb};
use crate::persistence::{engine_install, with_persistent_engine_for};
use std::sync::atomic::{AtomicBool, Ordering};

/// Files asked for per batch. The pass reads the connectivity state at the
/// boundary.
const BATCH: usize = 20;

/// Requests in flight at once, under the governor's shared pace.
const FETCH_CONCURRENCY: usize = 4;

/// Consecutive connectivity failures that end the pass: one whole batch.
const MAX_CONSECUTIVE_FAILURES: usize = BATCH;

/// The source recorded on a kept file.
pub const ORIGINAL_SOURCE: crate::persistence::SourceKind =
    crate::persistence::SourceKind::Intervals;

/// Bytes on the wire for one original file, at one flat rate for every format,
/// because the engine does not know a file's format until it arrives. Measured
/// against the live API on 2026-12-14 over a stratified sample of 180
/// activities: a FIT original averaged 115.9 KB as served (median 65 KB), and
/// a GPX original measured 1.40 MB and is priced at this same rate.
pub const WIRE_BYTES_PER_ORIGINAL: u64 = 116_000;

/// The wire bytes of `count` original files at the flat rate, saturating.
pub fn owed_original_bytes(count: u64) -> u64 {
    count.saturating_mul(WIRE_BYTES_PER_ORIGINAL)
}

static RUNNING: AtomicBool = AtomicBool::new(false);

/// Whether any part of the original files job is working now: the
/// intervals.icu pass, the Garmin pass or the re-encode.
pub(crate) fn running() -> bool {
    any_running(&[
        &RUNNING,
        &REENCODING,
        &crate::net::garmin::redownload::BACKFILLING,
    ])
}

pub(crate) fn any_running(parts: &[&AtomicBool]) -> bool {
    parts.iter().any(|part| part.load(Ordering::SeqCst))
}

/// The parts of the job that record a run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Part {
    Intervals,
    Garmin,
}

impl Part {
    fn flag(self) -> &'static AtomicBool {
        match self {
            Self::Intervals => &RUNNING,
            Self::Garmin => &crate::net::garmin::redownload::BACKFILLING,
        }
    }

    fn other(self) -> Self {
        match self {
            Self::Intervals => Self::Garmin,
            Self::Garmin => Self::Intervals,
        }
    }
}

/// The setting that records the athlete's pause of this download. It is kept
/// beside the series download's stop and is lifted by the athlete alone, so a
/// launch does not start the pass again.
pub const ORIGINALS_HOLD_KEY: &str = "__original_backfill_held";

/// Set by a pause so the pass in flight ends at its next batch.
static PAUSE_REQUESTED: AtomicBool = AtomicBool::new(false);

/// Whether the athlete has paused this download.
pub(crate) fn originals_paused(conn: &rusqlite::Connection) -> rusqlite::Result<bool> {
    Ok(crate::persistence::settings::setting_from(conn, ORIGINALS_HOLD_KEY)?.is_some())
}

/// The permission the pass reads: the series download's stop, or this
/// download's own pause.
fn effective_permission(conn: &rusqlite::Connection) -> rusqlite::Result<SeriesPermission> {
    let series = crate::net::stream_backfill::current_series_permission(conn)?;
    Ok(if originals_paused(conn)? {
        SeriesPermission::Held
    } else {
        series
    })
}

/// Pause the download. The pass in flight ends at its next batch of
/// [`BATCH`], and no launch or sync starts another until [`resume_originals`].
pub fn pause_originals() {
    PAUSE_REQUESTED.store(true, Ordering::SeqCst);
    crate::net::backfill_pass::store_hold_in_engine(ORIGINALS_HOLD_KEY, "Originals");
}

/// The pause, recorded on `conn`, for a caller that already holds the
/// library's connection.
pub(crate) fn pause_originals_on(conn: &rusqlite::Connection) {
    PAUSE_REQUESTED.store(true, Ordering::SeqCst);
    if crate::net::backfill_pass::store_hold(conn, ORIGINALS_HOLD_KEY).is_err() {
        log::warn!(
            "[Originals] the pause could not be recorded, so the next launch may start again"
        );
    }
}

/// Lift the pause and start the pass. Answers whether there was a pause.
pub fn resume_originals() -> bool {
    let was = crate::error::with_reader(originals_paused).is_ok_and(|held| held.unwrap_or(false));
    let _ = crate::error::with_engine(|e| e.delete_setting(ORIGINALS_HOLD_KEY));
    PAUSE_REQUESTED.store(false, Ordering::SeqCst);
    if was {
        autostart_original_backfill();
    }
    was
}

pub(crate) static REENCODING: AtomicBool = AtomicBool::new(false);

/// Activities one re-encode batch holds the engine for.
const REENCODE_BATCH: usize = 8;

/// Store the deflate originals kept before the columnar codec as columns, in
/// the background, a few activities at a time so the engine is free between
/// batches. A pass already running is not doubled.
fn autostart_reencode() {
    let Some(slot) = crate::threads::JobSlot::claim(&REENCODING) else {
        return;
    };
    let install = engine_install();
    crate::threads::spawn_background("veloq-reencode", move || {
        let _slot = slot;
        let mut after = String::new();
        loop {
            let Some(Ok(pass)) = with_persistent_engine_for(install, |engine| {
                crate::persistence::originals::reencode_deflate_originals(
                    &engine.db,
                    &after,
                    REENCODE_BATCH,
                )
            }) else {
                break;
            };
            match pass.next {
                Some(next) => after = next,
                None => break,
            }
            // Local work, so the pause is read and no request share is spent.
            if PAUSE_REQUESTED.load(Ordering::SeqCst) {
                break;
            }
        }
    });
}

/// What asking for one activity's file came to.
#[derive(Debug)]
pub(crate) enum Fetched {
    /// The server sent the file.
    File(Vec<u8>),
    /// The server holds no file for the activity.
    NoFile,
    /// Nothing was learned about the activity.
    Failed(NetError),
}

/// Whether a status says the server holds no file for the activity, as opposed
/// to a refusal of the account or a failure of the server.
fn means_no_file(e: &NetError) -> bool {
    e.is_absent_answer()
}

async fn fetch_one(source: &impl Source, upstream: &str) -> Fetched {
    match source
        .original_file(
            upstream,
            Dispatch::new(Lane::Backfill, Intent::OriginalFile),
        )
        .await
    {
        Ok(bytes) if bytes.is_empty() => Fetched::NoFile,
        Ok(bytes) => Fetched::File(bytes),
        Err(e) if means_no_file(&e) => Fetched::NoFile,
        Err(e) => Fetched::Failed(e),
    }
}

pub(crate) async fn fetch_batch(
    source: &impl Source,
    batch: &[OwedOriginal],
) -> Vec<(String, Fetched)> {
    use futures::stream::{self, StreamExt};

    stream::iter(batch.iter().cloned())
        .map(|owed| async move {
            let fetched = fetch_one(source, &owed.upstream_id).await;
            (owed.activity_id, fetched)
        })
        .buffer_unordered(FETCH_CONCURRENCY)
        .collect()
        .await
}

/// What one batch's store step did.
#[derive(Debug, Default)]
pub(crate) struct Applied {
    pub kept: u32,
    pub absent: u32,
    /// The activities counted above, each named once.
    pub items: Vec<RunItem>,
}

/// Two tallies are equal when their counts are: the items only name what the
/// counts hold.
impl PartialEq for Applied {
    fn eq(&self, other: &Self) -> bool {
        (self.kept, self.absent) == (other.kept, other.absent)
    }
}

impl Eq for Applied {}

impl Applied {
    /// A file kept for the activity `id`.
    pub(crate) fn keep(&mut self, id: &str) {
        self.kept += 1;
        self.items.push(RunItem::activity(RunItemRole::Changed, id));
    }

    /// The server holds no file for the activity `id`, which is passed over.
    pub(crate) fn find_absent(&mut self, id: &str) {
        self.absent += 1;
        self.items.push(
            RunItem::activity(RunItemRole::Skipped, id).with_reason(FfiRunEnd::OutOfReach.token()),
        );
    }
}

/// Keep each fetched file and mark each activity without one, in one pass over
/// the connection. A 403 is recorded as withheld, and an error about the one
/// activity or a file that will not store is counted against it, so neither is
/// asked for ahead of the older files on every pass. A full disk ends the
/// batch.
pub(crate) fn apply_batch(
    conn: &rusqlite::Connection,
    results: &[(String, Fetched)],
    now: i64,
) -> Result<Applied, NetError> {
    let mut applied = Applied::default();
    for (id, fetched) in results {
        let stored = match fetched {
            Fetched::File(bytes) => {
                keep_served(conn, id, ORIGINAL_SOURCE, format_of(bytes), bytes, now)
                    .map(|()| applied.keep(id))
            }
            Fetched::NoFile => {
                mark_original_absent(conn, id, now).map(|()| applied.find_absent(id))
            }
            Fetched::Failed(e) => match e.failed_ask() {
                FailedAsk::Withheld => {
                    log::info!("[Originals] {id} withheld by upstream (403)");
                    withhold_original(conn, id, now)
                }
                FailedAsk::Answered => count_original_attempt(conn, id, now),
                FailedAsk::Walk | FailedAsk::Unreachable => Ok(()),
            },
        };
        let stored = stored.and_then(|()| {
            match fetched {
                Fetched::Failed(_) => recorded_climbs::settle(conn, id, now),
                _ => recorded_climbs::settle_answered(conn, id, now),
            }
            .map(drop)
        });
        if let Err(e) = stored {
            match NetError::storage(format!("keeping the original of {id}"), &e) {
                full @ NetError::StorageFull(_) => return Err(full),
                other => {
                    log::warn!("[Originals] {other}");
                    if let Err(e) = count_original_attempt(conn, id, now) {
                        log::warn!("[Originals] counting the ask for {id} failed: {e}");
                    }
                }
            }
        }
    }
    Ok(applied)
}

/// What a batch's refusals say about when to ask again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Refusal {
    /// The latest time a governor deferral named.
    pub deferred_until: Option<chrono::DateTime<chrono::Utc>>,
    /// A 429 was among the refusals.
    pub rate_limited: bool,
}

/// The refusal a batch met, or `None` when none of its requests was refused.
pub(crate) fn refusal_in(results: &[(String, Fetched)]) -> Option<Refusal> {
    let mut found: Option<Refusal> = None;
    for (_, fetched) in results {
        let Fetched::Failed(e) = fetched else {
            continue;
        };
        if !e.is_refusal() {
            continue;
        }
        let refusal = found.get_or_insert(Refusal {
            deferred_until: None,
            rate_limited: false,
        });
        match e {
            NetError::Deferred { until } => {
                refusal.deferred_until = refusal.deferred_until.max(Some(*until));
            }
            _ => refusal.rate_limited = true,
        }
    }
    found
}

/// Why a pass ended before its queue did.
#[derive(Debug)]
pub(crate) enum Stopped {
    Unauthorized,
    /// The athlete the pass was started for is no longer the one signed in:
    /// a sign-out, or a second athlete signing in.
    SignedOut,
    Refused(Refusal),
    Offline,
    StorageFull,
    Superseded,
    NothingToWorkWith,
    Paused,
    Failed,
}

impl Stopped {
    /// Why the run ended, as its record says it.
    pub(crate) fn end(&self) -> (RunOutcome, FfiRunEnd) {
        use crate::persistence::job_failures::FfiJobFailureReason as Reason;
        match self {
            Self::Unauthorized => (RunOutcome::Failed, FfiRunEnd::error(Reason::SignInExpired)),
            Self::SignedOut => (RunOutcome::Stopped, FfiRunEnd::Stopped),
            Self::Refused(refusal) => (
                RunOutcome::Deferred,
                crate::net::backfill_pass::refused_end(refusal.rate_limited),
            ),
            Self::Offline | Self::NothingToWorkWith => (RunOutcome::Deferred, FfiRunEnd::Offline),
            Self::StorageFull => (RunOutcome::Failed, FfiRunEnd::error(Reason::StorageFull)),
            Self::Superseded => (RunOutcome::Stopped, FfiRunEnd::AppClosed),
            Self::Paused => (RunOutcome::Paused, FfiRunEnd::Stopped),
            Self::Failed => (RunOutcome::Failed, FfiRunEnd::error(Reason::Other)),
        }
    }
}

/// Record a pass over `handled` activities: the files it kept, the activities
/// it found the server holds none for, and what stopped it, `None` for a pass
/// that walked its whole queue. What it neither kept nor found absent is left.
pub(crate) fn record_run(
    conn: &rusqlite::Connection,
    handled: u32,
    applied: &Applied,
    stopped: Option<(RunOutcome, FfiRunEnd)>,
    started_at: i64,
) {
    record_part_run(conn, Part::Intervals, handled, applied, stopped, started_at);
}

/// Record the run of one `part`. The row keeps one last run, so when the other
/// recording part is still working this one leaves the record to it, and the
/// part that ends last writes it.
pub(crate) fn record_part_run(
    conn: &rusqlite::Connection,
    part: Part,
    handled: u32,
    applied: &Applied,
    stopped: Option<(RunOutcome, FfiRunEnd)>,
    started_at: i64,
) {
    if part.other().flag().load(Ordering::SeqCst) {
        return;
    }
    let left = handled.saturating_sub(applied.kept.saturating_add(applied.absent));
    let (outcome, ended_because) = stopped.unwrap_or(if left == 0 {
        (RunOutcome::Complete, FfiRunEnd::Finished)
    } else {
        (RunOutcome::Partial, FfiRunEnd::Finished)
    });
    record_job_run_items(
        conn,
        &JobRun {
            job: BackgroundJob::OriginalFiles,
            finished_at: crate::WholeNumber(now_ms()),
            outcome,
            handled,
            added: 0,
            changed: applied.kept,
            retired: 0,
            failed: 0,
            ended_because: Some(ended_because),
            left: Some(left),
        },
        Some(started_at),
        &applied.items,
    );
}

/// Walk the queue in batches. Returns how many files were kept and how many
/// activities were marked as having none.
async fn drain(
    source: &impl Source,
    install: u64,
    queue: &[OwedOriginal],
) -> (Applied, Option<Stopped>) {
    let mut total = Applied::default();
    let mut consecutive_failures = 0usize;
    for (chunk, batch) in queue.chunks(BATCH).enumerate() {
        if chunk > 0 {
            crate::net::pacing::pause();
        }
        if PAUSE_REQUESTED.load(Ordering::SeqCst) {
            return (total, Some(Stopped::Paused));
        }
        if crate::net::connectivity::is_offline() {
            return (total, Some(Stopped::Offline));
        }
        // Read before every batch: the transport was built with the token
        // already in it, so a sign-out does not stop a fetch on its own.
        if !crate::net::sync::still_signed_in(source.account()) {
            return (total, Some(Stopped::SignedOut));
        }
        let results = fetch_batch(source, batch).await;
        if results
            .iter()
            .any(|(_, f)| matches!(f, Fetched::Failed(NetError::Unauthorized)))
        {
            return (total, Some(Stopped::Unauthorized));
        }
        let refused = refusal_in(&results);
        for (_, f) in &results {
            match f {
                Fetched::Failed(e) if e.is_connectivity() => consecutive_failures += 1,
                _ => consecutive_failures = 0,
            }
        }
        let now = now_ms();
        let applied = with_persistent_engine_for(install, |engine| {
            let applied = apply_batch(&engine.db, &results, now);
            let ids: Vec<String> = results.iter().map(|(id, _)| id.clone()).collect();
            engine.reload_recorded_climbs(&ids);
            applied
        });
        match applied {
            None => return (total, Some(Stopped::Superseded)),
            Some(Err(_)) => return (total, Some(Stopped::StorageFull)),
            Some(Ok(a)) => {
                total.kept += a.kept;
                total.absent += a.absent;
                total.items.extend(a.items);
            }
        }
        if let Some(refusal) = refused {
            return (total, Some(Stopped::Refused(refusal)));
        }
        if consecutive_failures >= MAX_CONSECUTIVE_FAILURES {
            return (total, Some(Stopped::NothingToWorkWith));
        }
    }
    (total, None)
}

/// Whether the automatic start should run a pass over the whole library. The
/// download permission is the one the stream pass reads: the athlete's stop
/// holds this pass too.
pub(crate) fn should_autostart(owed: usize, permission: SeriesPermission, running: bool) -> bool {
    owed > 0 && !running && permission == SeriesPermission::Granted
}

/// Whether the files a corrected activity's climb waits on may be asked for:
/// never past the athlete's stop.
fn climbs_may_start(waiting: usize, permission: SeriesPermission) -> bool {
    waiting > 0
        && match permission {
            SeriesPermission::Held => false,
            SeriesPermission::Granted => true,
        }
}

/// The files to ask for: those a corrected activity's climb waits on, then,
/// when `whole` is set, every other original the library owes.
fn queue_of(climbs: &[OwedClimb], originals: Vec<OwedOriginal>, whole: bool) -> Vec<OwedOriginal> {
    let mut queue: Vec<OwedOriginal> = climbs
        .iter()
        .filter(|climb| !climb.local)
        .filter_map(|climb| {
            Some(OwedOriginal {
                activity_id: climb.activity_id.clone(),
                upstream_id: climb.upstream_id.clone()?,
            })
        })
        .collect();
    if whole {
        let asked: std::collections::HashSet<String> =
            queue.iter().map(|owed| owed.activity_id.clone()).collect();
        queue.extend(
            originals
                .into_iter()
                .filter(|owed| !asked.contains(&owed.activity_id)),
        );
    }
    queue
}

/// Settle the climbs the library can answer with no request.
fn settle_local_climbs(install: u64) {
    let Ok(Ok(climbs)) = crate::error::with_reader(recorded_climbs::owed) else {
        return;
    };
    let local: Vec<String> = climbs
        .into_iter()
        .filter(|climb| climb.local)
        .map(|climb| climb.activity_id)
        .collect();
    let mut any = false;
    for batch in local.chunks(BATCH) {
        let settled = with_persistent_engine_for(install, |engine| {
            let now = now_ms();
            let mut settled = Vec::new();
            for id in batch {
                match recorded_climbs::settle(&engine.db, id, now) {
                    Ok(true) => settled.push(id.clone()),
                    Ok(false) => {}
                    Err(e) => log::warn!("[Originals] climb of {id} not settled: {e}"),
                }
            }
            engine.reload_recorded_climbs(&settled);
            !settled.is_empty()
        });
        match settled {
            Some(settled) => any |= settled,
            None => break,
        }
    }
    if any {
        crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    }
}

/// Start a pass in the background when the library owes originals or a
/// corrected activity owes its recorded climb, after the stream backfill has
/// finished with the connection. Called after a sync settles and after a stream
/// pass ends.
///
/// Answers whether a pass was started.
pub fn autostart_original_backfill() -> bool {
    autostart_reencode();
    crate::net::garmin::redownload::autostart_backfill();
    if RUNNING.load(Ordering::SeqCst) || crate::net::connectivity::is_offline() {
        return false;
    }
    let Ok(Ok((originals, climbs, permission))) = crate::error::with_reader(|conn| {
        let originals = usize::try_from(originals_owed_count(conn)?).unwrap_or(usize::MAX);
        let climbs = recorded_climbs::owed(conn)?;
        let permission = effective_permission(conn)?;
        Ok::<_, rusqlite::Error>((originals, climbs, permission))
    }) else {
        return false;
    };
    let whole = should_autostart(originals, permission, false);
    let waiting = queue_of(&climbs, Vec::new(), false).len();
    let settleable = climbs.iter().any(|climb| climb.local);
    let climbs_may = climbs_may_start(waiting, permission);
    let hold = crate::net::resume::original_files_hold().map(|hold| hold.until);
    let asks = whole || climbs_may;
    crate::net::governor::GOVERNOR.note_originals_owed(chrono::Utc::now(), asks);
    // A hold with files owed must leave a wake behind: an earlier wake may have
    // fired and cleared the schedule, and nothing else restarts the download at
    // the reset.
    if let (true, Some(until)) = (asks, hold) {
        crate::net::resume::resume_at(until);
    }
    match start_of(asks, settleable, hold) {
        Start::No => return false,
        Start::SettleOnly => {
            settle_local_climbs(engine_install());
            return false;
        }
        Start::Pass => {}
    }
    let Some(Ok(session)) = crate::net::sync::current_session() else {
        return false;
    };
    let Some(slot) = crate::threads::JobSlot::claim(&RUNNING) else {
        return false;
    };
    let install = engine_install();
    crate::threads::spawn_background("veloq-originals", move || {
        let _slot = slot;
        let _mark = crate::persistence::job_now::begin(
            crate::persistence::job_runs::BackgroundJob::OriginalFiles,
        );
        run_pass(install, &session, whole, permission);
    });
    true
}

/// What an automatic start does: run a pass, settle the climbs that need no
/// request, or nothing.
#[derive(Debug, PartialEq, Eq)]
enum Start {
    Pass,
    SettleOnly,
    No,
}

/// The start for a library with files to ask for (`asks`) or climbs a local
/// file settles (`settleable`). While the governor holds the original files,
/// every request would be deferred, so nothing is asked for and the pass is
/// not started to record that.
fn start_of(asks: bool, settleable: bool, hold: Option<chrono::DateTime<chrono::Utc>>) -> Start {
    match (hold.is_some(), asks || settleable, settleable) {
        (_, false, _) => Start::No,
        (false, true, _) => Start::Pass,
        (true, true, true) => Start::SettleOnly,
        (true, true, false) => Start::No,
    }
}

fn run_pass(install: u64, session: &LiveSource, whole: bool, permission: SeriesPermission) {
    let started_at = now_ms();
    settle_local_climbs(install);
    let Ok(Ok((originals, climbs))) = crate::error::with_reader(|conn| {
        Ok::<_, rusqlite::Error>((originals_owed(conn)?, recorded_climbs::owed(conn)?))
    }) else {
        return;
    };
    let waiting = queue_of(&climbs, Vec::new(), false).len();
    let climbs = if climbs_may_start(waiting, permission) {
        climbs
    } else {
        Vec::new()
    };
    let queue = queue_of(&climbs, originals, whole);
    if queue.is_empty() {
        return;
    }
    log::info!("[Originals] pass starting over {} activities", queue.len());
    let (applied, stopped) = crate::runtime::block_on(drain(session, install, &queue));
    if !climbs.is_empty() {
        crate::observer::notify(crate::observer::Announcement::ActivitiesStored);
    }
    match stopped {
        Some(Stopped::Unauthorized) => {
            crate::runtime::block_on(crate::net::sync::park_auth_expired(session));
        }
        Some(Stopped::Refused(refusal)) => {
            let at = session.transport().refusals_lift_at(
                refusal.deferred_until,
                refusal.rate_limited,
                chrono::Utc::now(),
            );
            crate::net::resume::resume_at(at);
        }
        _ => {}
    }
    log::info!(
        "[Originals] pass ended: {} kept, {} without a file, stopped: {:?}",
        applied.kept,
        applied.absent,
        stopped
    );
    let handled = u32::try_from(queue.len()).unwrap_or(u32::MAX);
    let _ = with_persistent_engine_for(install, |engine| {
        record_run(
            &engine.db,
            handled,
            &applied,
            stopped.as_ref().map(Stopped::end),
            started_at,
        );
    });
    // A kept file is something the re-derive pass can write a served ride's
    // rounded series from, and keeping it made the ride owed again.
    if applied.kept > 0 {
        crate::net::import::rebuild::start_rederive_pass();
    }
}

#[cfg(test)]
#[path = "tests/original_backfill.rs"]
mod tests;
