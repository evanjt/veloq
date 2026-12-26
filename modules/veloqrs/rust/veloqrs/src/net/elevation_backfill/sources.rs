//! Settling the recorded series of tracks already fetched.

use super::*;

// ============================================================================
// The series a fetched track carries
// ============================================================================

/// What one walk of [`PersistentEngine::tracks_owed_elevation_source`] did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SourceWalk {
    /// Tracks whose points already carried the recorded series, now named as
    /// carrying it.
    pub recorded: u32,
    /// Tracks whose points took the recorded series in place of another.
    pub restated: u32,
    /// Tracks upstream holds no recorded series for, settled as having no
    /// elevation.
    pub without: u32,
    /// Tracks whose sample count no longer matches upstream, handed back to the
    /// elevation queue.
    pub handed_back: u32,
    /// Tracks upstream answered about with nothing to settle them by, counted
    /// against them.
    pub unanswered: u32,
    /// Whether the walk ended before its list did.
    pub stopped: bool,
    /// Whether the walk ended on a rejected credential, as opposed to an
    /// offline, paused or signed-out stop.
    pub unauthorized: bool,
}

/// Settle every track whose recorded series the store holds beside the
/// corrected one it carries. Makes no request, so it runs whatever the network,
/// the credential and the pause say. Returns how many settled.
pub(super) fn settle_held_elevation(install: u64) -> usize {
    let held = match with_persistent_engine_for(install, |engine| {
        engine.tracks_holding_recorded_elevation()
    }) {
        Some(Ok(held)) => held,
        Some(Err(e)) => {
            log::warn!("[Elevation] held series unreadable: {}", e);
            return 0;
        }
        None => return 0,
    };
    let mut settled = 0;
    for batch in held.chunks(BATCH) {
        let moved = with_persistent_engine_for(install, |engine| {
            let mut moved = Vec::new();
            for id in batch {
                match engine.settle_held_elevation(id) {
                    Ok(SourceSettled::Recorded | SourceSettled::Restated) => moved.push(id.clone()),
                    Ok(SourceSettled::Misfit | SourceSettled::Missing) => {}
                    Err(e) => log::warn!("[Elevation] held series of {} not settled: {}", id, e),
                }
            }
            moved
        })
        .unwrap_or_default();
        settled += moved.len();
        announce(moved, Vec::new());
        crate::persistence::yield_to_waiters();
    }
    if settled > 0 {
        log::info!("[Elevation] {} tracks settled from held series", settled);
    }
    settled
}

/// Settle the elevation of every fetched track that does not carry what its
/// device recorded, by asking for it.
///
/// One elevation-only read per track, the cheap ask the backfill makes. A
/// track handed back is owed elevation again, so the ladder that drains that
/// queue is armed for it.
pub(super) fn resolve_sources(install: u64, session: &LiveSource) -> SourceWalk {
    let (queue, upstream) = match with_persistent_engine_for(install, |engine| {
        let queue = engine.tracks_owed_elevation_source()?;
        let upstream = engine.intervals_ids(&queue);
        Ok::<_, rusqlite::Error>((queue, upstream))
    }) {
        Some(Ok(found)) => found,
        Some(Err(e)) => {
            log::warn!("[Elevation] series queue unreadable: {}", e);
            return SourceWalk::default();
        }
        None => return SourceWalk::default(),
    };
    if queue.is_empty() {
        return SourceWalk::default();
    }
    log::info!(
        "[Elevation] settling the elevation of {} tracks",
        queue.len()
    );
    let walk = resolve_sources_with(
        install,
        &queue,
        || crate::net::sync::still_signed_in(session.account()),
        |ids, ask| crate::runtime::block_on(fetch_batch(session, ids, ask, &upstream)),
    );
    log::info!(
        "[Elevation] settled: {} as stored, {} restated, {} without elevation, {} handed back, \
         {} unanswered{}",
        walk.recorded,
        walk.restated,
        walk.without,
        walk.handed_back,
        walk.unanswered,
        if walk.stopped { ", stopped early" } else { "" }
    );
    if walk.handed_back > 0 {
        arm_resume_ladder(None);
    }
    if walk.unauthorized {
        // Nothing else asks upstream between syncs, so a credential rejected
        // here is reported the way the drain reports one.
        crate::runtime::block_on(crate::net::sync::park_auth_expired(session));
    }
    walk
}

/// One batch of the settle's answers, sorted by what each says about its track.
#[derive(Default)]
struct SourceAnswers {
    /// The recorded series, as it answered the ask.
    recorded: Vec<(String, Vec<f64>)>,
    /// Upstream answered and holds no recorded series.
    without: Vec<String>,
    /// Nothing came back, which the whole-track ask can tell apart.
    empty: Vec<String>,
    /// Upstream answered with nothing to settle by.
    unanswered: Vec<String>,
    /// intervals.icu or the request budget refused, which speaks for every
    /// track behind it.
    refused: bool,
    unauthorized: bool,
    /// Asks the connection lost, and whether any was answered.
    failed: usize,
    answered: bool,
}

impl SourceAnswers {
    fn sort(fetched: Vec<(String, Fetched)>) -> Self {
        let mut out = Self::default();
        for (id, result) in fetched {
            match result {
                Fetched::Failed(NetError::Unauthorized) => {
                    out.unauthorized = true;
                    continue;
                }
                // Owed and never counted against the track, and the walk
                // stops once this batch is settled.
                Fetched::Failed(e) if e.is_refusal() => {
                    out.refused = true;
                    continue;
                }
                Fetched::Failed(e) if e.is_connectivity() => {
                    out.failed += 1;
                    continue;
                }
                Fetched::Altitudes(altitudes) => out.recorded.push((id, altitudes)),
                Fetched::Elevated(points, _) => out.recorded.push((
                    id,
                    points
                        .iter()
                        .map(|p| p.elevation.unwrap_or(f64::NAN))
                        .collect(),
                )),
                Fetched::NoAltitude => out.without.push(id),
                Fetched::Empty => out.empty.push(id),
                Fetched::Wide(_) | Fetched::Failed(_) => out.unanswered.push(id),
            }
            out.answered = true;
        }
        out
    }
}

/// Write what one batch was answered, in one take of the engine, and return the
/// tracks whose recorded series covers another number of samples.
///
/// A track upstream holds no recorded series for is settled without elevation
/// when it carries the corrected one. A track whose series nothing names is
/// counted as unanswered instead: its points may be the ones the phone
/// recorded.
fn settle_answers(install: u64, answers: SourceAnswers, walk: &mut SourceWalk) -> Vec<String> {
    let SourceAnswers {
        recorded,
        without,
        mut unanswered,
        ..
    } = answers;
    let (misfits, moved) = with_persistent_engine_for(install, |engine| {
        let mut misfits = Vec::new();
        let mut moved = Vec::new();
        for (id, series) in &recorded {
            match engine.settle_elevation_source(id, series) {
                Ok(SourceSettled::Recorded) => {
                    walk.recorded += 1;
                    moved.push(id.clone());
                }
                Ok(SourceSettled::Restated) => {
                    walk.restated += 1;
                    moved.push(id.clone());
                }
                Ok(SourceSettled::Misfit) => misfits.push(id.clone()),
                Ok(SourceSettled::Missing) => {}
                Err(e) => log::warn!("[Elevation] elevation of {} not settled: {}", id, e),
            }
        }
        for id in without {
            match engine.settle_without_elevation(&id) {
                Ok(true) => {
                    walk.without += 1;
                    moved.push(id);
                }
                Ok(false) => unanswered.push(id),
                Err(e) => log::warn!("[Elevation] elevation of {} not settled: {}", id, e),
            }
        }
        if !unanswered.is_empty() {
            match engine.record_elevation_attempts(&unanswered, ELEVATION_ATTEMPT_LIMIT) {
                Ok(_) => walk.unanswered += unanswered.len() as u32,
                Err(e) => log::warn!("[Elevation] elevation asks not counted: {}", e),
            }
        }
        (misfits, moved)
    })
    .unwrap_or_default();
    // Outside the closure, so the reader this wakes is not woken into the
    // engine lock this thread still holds.
    announce(moved, Vec::new());
    misfits
}

/// The walk, with the fetch handed in. Stops where the backfill's walk stops:
/// another library installed, a sign-out, the network gone, a pause, a
/// rejected credential, or a whole batch of the connection refusing.
///
/// A series of another length, and an answer with nothing in it, are asked
/// again as a whole track. Only that ask drops the samples upstream holds no
/// position for, which the stored track left out too, so a length that still
/// differs is an activity upstream re-processed.
pub(super) fn resolve_sources_with(
    install: u64,
    queue: &[String],
    mut still_signed_in: impl FnMut() -> bool,
    mut fetch: impl FnMut(&[String], Ask) -> Vec<(String, Fetched)>,
) -> SourceWalk {
    let mut walk = SourceWalk::default();
    let mut consecutive_failures = 0usize;
    for batch in queue.chunks(BATCH) {
        if engine_install() != install
            || !still_signed_in()
            || crate::net::connectivity::is_offline()
            || elevation_backfill_paused()
        {
            walk.stopped = true;
            return walk;
        }
        let mut ask = Ask::Elevation;
        let mut ids = batch.to_vec();
        while !ids.is_empty() {
            let mut answers = SourceAnswers::sort(fetch(&ids, ask));
            if answers.unauthorized {
                walk.stopped = true;
                walk.unauthorized = true;
                return walk;
            }
            consecutive_failures = if answers.answered {
                answers.failed
            } else {
                consecutive_failures + answers.failed
            };
            let stop = answers.refused || consecutive_failures >= MAX_CONSECUTIVE_FAILURES;
            let mut again = std::mem::take(&mut answers.empty);
            if ask == Ask::Track {
                answers.unanswered.append(&mut again);
            }
            let misfits = settle_answers(install, answers, &mut walk);
            if ask == Ask::Track {
                walk.handed_back += hand_back(install, &misfits);
                ids = Vec::new();
            } else {
                again.extend(misfits);
                ids = again;
            }
            if stop {
                walk.stopped = true;
                return walk;
            }
            ask = Ask::Track;
        }
    }
    walk
}

/// Put the tracks upstream re-processed back in the elevation queue, whose pass
/// replaces each whole. Returns how many went.
fn hand_back(install: u64, ids: &[String]) -> u32 {
    if ids.is_empty() {
        return 0;
    }
    with_persistent_engine_for(install, |engine| {
        ids.iter()
            .filter(|id| match engine.hand_back_elevation(id) {
                Ok(handed) => handed,
                Err(e) => {
                    log::warn!("[Elevation] {} not handed back: {}", id, e);
                    false
                }
            })
            .count() as u32
    })
    .unwrap_or(0)
}

/// Put the settle of the unsettled tracks on a thread when nothing holds the
/// slot.
///
/// For a launch whose elevation queue is empty: a pass that runs settles them
/// itself once its queue is done, and the slot it holds refuses this. The
/// tracks whose recorded series is held settle offline, paused and signed out
/// too; the rest wait for a connection and a credential.
pub(crate) fn start_source_pass() {
    use crate::persistence::{
        ELEVATION_SOURCE_CORRECTED, ELEVATION_STATE_FETCHED, activities::HELD_ELEVATION_SQL,
    };
    let exists = |conn: &rusqlite::Connection, sql: &str, bound: &[i64]| {
        conn.query_row(
            &format!("SELECT EXISTS ({sql})"),
            rusqlite::params_from_iter(bound),
            |row| row.get::<_, bool>(0),
        )
        .unwrap_or(false)
    };
    let (held, owed) = crate::error::with_reader(|conn| {
        let held = [
            i64::from(ELEVATION_STATE_FETCHED),
            i64::from(ELEVATION_SOURCE_CORRECTED),
        ];
        (
            exists(conn, HELD_ELEVATION_SQL, &held),
            exists(conn, ELEVATION_SOURCE_QUEUE_SQL, &source_queue_params()),
        )
    })
    .unwrap_or((false, false));
    let session = (owed && !elevation_backfill_paused() && !crate::net::connectivity::is_offline())
        .then(crate::net::sync::current_session)
        .flatten()
        .and_then(Result::ok);
    if !held && session.is_none() {
        return;
    }
    let Some(slot) = BACKFILL.claim() else {
        return;
    };
    let install = engine_install();
    crate::threads::spawn_background("veloq-elev", move || {
        let _slot = slot;
        settle_held_elevation(install);
        if let Some(session) = session {
            resolve_sources(install, &session);
        }
    });
}
