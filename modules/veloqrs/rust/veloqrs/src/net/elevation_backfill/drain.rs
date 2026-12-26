//! The walks that drain the queue and what each leaves owing.

use super::*;

/// Why a pass ended before its queue did.
pub(super) enum Stopped {
    SignedOut,
    /// Another library was installed under the walk, so what it fetches would
    /// be discarded and what it holds would keep detection suspended.
    Superseded,
    /// The credential was rejected, so every remaining request would be too.
    Unauthorized,
    /// Nothing to work with: [`MAX_CONSECUTIVE_FAILURES`] in a row.
    NothingToWorkWith,
    /// TypeScript says the network is gone, so the rest of the queue would
    /// only be spent discovering that one request at a time.
    Offline,
    /// The athlete paused the download.
    Paused,
    /// Route Matching was switched off during the download.
    SwitchedOff,
    /// intervals.icu refused, or the request budget deferred, the walk. It
    /// lifts at the latest `until` a deferral named, and when a 429 was among
    /// the refusals, no earlier than the cooldown it left.
    Refused {
        until: Option<chrono::DateTime<chrono::Utc>>,
        rate_limited: bool,
    },
}

/// Ask again for the tracks the connection refused, in bounded rounds that
/// wait longer each time.
///
/// Skipped when the first walk stopped: a rejected credential rejects the
/// retry too, and the consecutive-failure threshold has already established
/// that the connection is gone rather than blinking. Returns the accumulated
/// outcome, why the pass ended if it did, and what is still owed.
pub(super) fn re_ask(
    install: u64,
    session: &LiveSource,
    first: Walk,
) -> (BackfillOutcome, Option<Stopped>, Vec<(String, String)>) {
    re_ask_with(
        first,
        |delay| {
            session.transport().governor().backoff_pause_blocking(delay);
            true
        },
        |queue| drain_queue(install, session, queue, false),
    )
}

/// The ladder itself, with the waiting and the asking handed in.
///
/// Split from [`re_ask`] the way [`drain_queue_with`] is split from
/// [`drain_queue`], and for the same reason `resume_ladder` takes its sleep:
/// the schedule is an array, and a test that has to spend it to read it costs
/// the suite the whole ladder and asserts on wall clock, which two earlier
/// passes over this file already failed on.
///
/// `wait` returning false ends the re-asking at that round, which is both how
/// a test skips the ladder and the only cancel this pass has.
pub(super) fn re_ask_with(
    first: Walk,
    mut wait: impl FnMut(Duration) -> bool,
    mut ask: impl FnMut(&[(String, String)]) -> Walk,
) -> (BackfillOutcome, Option<Stopped>, Vec<(String, String)>) {
    let Walk {
        mut outcome,
        stopped,
        mut refused,
        unasked,
    } = first;

    if stopped.is_some() {
        return (outcome, stopped, refused);
    }

    let mut stopped = None;
    for delay in backfill_retry_delays() {
        if refused.is_empty() {
            break;
        }
        log::info!(
            "[Elevation] re-asking {} refused tracks in {:?}",
            refused.len(),
            delay
        );
        if !wait(delay) {
            break;
        }

        let round = ask(&refused);
        outcome.elevated += round.outcome.elevated;
        outcome.unavailable += round.outcome.unavailable;
        outcome.failed += round.outcome.failed;
        outcome.items.extend(round.outcome.items);
        // A round that stopped part way never asked the rest, and they were
        // refused once already, so they stay owed rather than disappearing.
        refused = round.refused;
        refused.extend(round.unasked);
        if round.stopped.is_some() {
            stopped = round.stopped;
            break;
        }
    }

    refused.extend(unasked);
    (outcome, stopped, refused)
}

/// One walk of a list of tracks, and what it left owing.
pub(super) struct Walk {
    pub(super) outcome: BackfillOutcome,
    /// Why the walk ended before its list did, if it did.
    pub(super) stopped: Option<Stopped>,
    /// Asked, and the connection refused. Worth asking again.
    pub(super) refused: Vec<(String, String)>,
    /// Never asked, because the walk stopped first.
    pub(super) unasked: Vec<(String, String)>,
}

impl Walk {
    /// This walk reached the end of its list, and `next` is the walk of the
    /// list behind it.
    pub(super) fn then(mut self, next: Walk) -> Walk {
        self.outcome.absorb(next.outcome);
        self.refused.extend(next.refused);
        Walk {
            outcome: self.outcome,
            stopped: next.stopped,
            refused: self.refused,
            unasked: next.unasked,
        }
    }
}

/// Whether this release still owes the catch-up the upgrade's slower pace
/// covers: elevation to fetch, a track's elevation source to settle, series, or
/// original files. One answer for every place that ends the pace, so the cutover
/// being done, or one queue being empty, never ends it while another is owed.
pub(crate) fn catch_up_owed(conn: &rusqlite::Connection) -> SqlResult<bool> {
    if pooled_elevation_backfill_remaining(conn)? > 0 {
        return Ok(true);
    }
    if conn
        .prepare(ELEVATION_SOURCE_QUEUE_SQL)?
        .query(source_queue_params())?
        .next()?
        .is_some()
    {
        return Ok(true);
    }
    if crate::persistence::streams::pooled::backfill_remaining(
        conn,
        crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT,
    )? > 0
    {
        return Ok(true);
    }
    Ok(crate::persistence::originals::originals_owed_count(conn)? > 0)
}

/// End the upgrade pace when nothing it covers is owed any more. A day stored by
/// an earlier release, or a catch-up that has drained, never holds the install
/// to the trickle. An unreadable answer leaves the pace as it is.
pub(crate) fn settle_upgrade_day(conn: &rusqlite::Connection) {
    // The catch-up count reads four queues, and nearly every open has no day.
    if !crate::net::governor::GOVERNOR.upgrade_day_held() {
        return;
    }
    if matches!(catch_up_owed(conn), Ok(false)) {
        crate::net::governor::GOVERNOR.clear_upgrade_day(crate::net::governor::GOVERNOR.now());
    }
}

/// The pass's walk. When the detector cutover is owed it is two walks, the
/// newest slice first, with the cutover handed over between them once the
/// slice is decided, so the athlete's recent sections do not wait for the
/// rest of the library. Returns whether that hand-over started a cut.
///
/// A slice that is the whole queue is not split: the pass's own terminal cut
/// is that cut. A slice already decided leaves the first walk empty, and the
/// cutover starts before a single request.
pub(super) fn drain_staged(
    install: u64,
    session: &LiveSource,
    queue: &[(String, String)],
) -> (Walk, bool) {
    let owed = read_for(install, |conn| {
        crate::persistence::cutover::pooled::cutover_is_owed(conn)
            .then(|| pooled_cutover_slice(conn).ok())
    });
    let Some(slice) = owed.flatten().flatten() else {
        return (drain_queue(install, session, queue, true), false);
    };
    crate::persistence::cutover::mark_upgrade_day();
    let slice: std::collections::HashSet<String> = slice.into_iter().map(|(id, _)| id).collect();
    let (head, tail) = split_at_slice(queue, &slice);
    if tail.is_empty() {
        return (drain_queue(install, session, queue, true), false);
    }
    let mut walk = drain_queue(install, session, &head, true);
    if walk.stopped.is_some() {
        walk.unasked.extend(tail);
        return (walk, false);
    }
    let cut = cut_on_slice(install);
    if cut {
        BACKFILL.detects.fetch_add(1, Ordering::Relaxed);
    }
    (walk.then(drain_queue(install, session, &tail, true)), cut)
}

/// Walk a list of tracks in batches, fetching and storing what it can.
///
/// `count_progress` is false for a retry round, which also counts no failed ask
/// against a track's limit, so one pass costs a track one ask however many
/// rounds re-ask it: those tracks are already in
/// the completed count from the first walk, and counting them again pushes the
/// progress line past its own total.
pub(super) fn drain_queue(
    install: u64,
    session: &LiveSource,
    queue: &[(String, String)],
    count_progress: bool,
) -> Walk {
    // Resolved once for the walk, so the dispatch loop never waits on the
    // engine lock.
    let keys: Vec<String> = queue.iter().map(|(id, _)| id.clone()).collect();
    let upstream = with_persistent_engine_for(install, |engine| engine.intervals_ids(&keys))
        .unwrap_or_default();
    drain_queue_asking(
        install,
        queue,
        count_progress,
        || crate::net::sync::still_signed_in(session.account()),
        |ids| wide_asks(install, ids),
        |ids, ask| crate::runtime::block_on(fetch_batch(session, ids, ask, &upstream)),
    )
}

/// Which of `ids` to ask for the whole series set rather than elevation
/// alone: the tracks the stream pass owes, and none at all unless the athlete's answers allow the
/// series download. Read before every batch, so a yes given while the pass
/// runs reaches the tracks it has not asked yet.
///
/// An unreadable answer is read as no. The elevation ask is the one this pass
/// owes, and a series download the athlete never allowed is not one to make
/// on a guess.
pub(super) fn wide_asks(install: u64, ids: &[String]) -> std::collections::HashSet<String> {
    use crate::net::stream_backfill::{
        STREAM_ATTEMPT_LIMIT, SeriesPermission, current_series_permission,
    };
    // A read, so it goes through the pool. The library it reads is the one
    // installed now, and a walk whose library was replaced stops at the next
    // batch boundary before anything it asks for is stored.
    if engine_install() != install {
        return std::collections::HashSet::new();
    }
    crate::error::with_reader(|conn| {
        if current_series_permission(conn)? != SeriesPermission::Granted {
            return Ok(std::collections::HashSet::new());
        }
        crate::persistence::streams::pooled::owed_among(conn, ids, STREAM_ATTEMPT_LIMIT)
    })
    .ok()
    .and_then(|owed: SqlResult<_>| owed.ok())
    .unwrap_or_default()
}

/// The walk itself, with the fetch handed in.
///
/// Split from [`drain_queue`] so the stop conditions can be exercised without
/// a transport: everything that ends a walk early is decided here.
#[cfg(test)]
pub(super) fn drain_queue_with(
    install: u64,
    queue: &[(String, String)],
    count_progress: bool,
    fetch: impl FnMut(&[String], Ask) -> Vec<(String, Fetched)>,
) -> Walk {
    drain_queue_with_auth(install, queue, count_progress, || true, fetch)
}

#[cfg(test)]
pub(super) fn drain_queue_with_auth(
    install: u64,
    queue: &[(String, String)],
    count_progress: bool,
    still_signed_in: impl FnMut() -> bool,
    fetch: impl FnMut(&[String], Ask) -> Vec<(String, Fetched)>,
) -> Walk {
    drain_queue_asking(
        install,
        queue,
        count_progress,
        still_signed_in,
        |_| std::collections::HashSet::new(),
        fetch,
    )
}

/// The walk, with which tracks to ask wide handed in beside the fetch.
pub(super) fn drain_queue_asking(
    install: u64,
    queue: &[(String, String)],
    count_progress: bool,
    mut still_signed_in: impl FnMut() -> bool,
    mut wide: impl FnMut(&[String]) -> std::collections::HashSet<String>,
    mut fetch: impl FnMut(&[String], Ask) -> Vec<(String, Fetched)>,
) -> Walk {
    let mut outcome = BackfillOutcome {
        queued: queue.len() as u32,
        ..BackfillOutcome::default()
    };
    let mut refused: Vec<(String, String)> = Vec::new();

    let mut consecutive_failures = 0usize;

    for (chunk, batch) in queue.chunks(BATCH).enumerate() {
        // Before the checks below, so a pass that waited behind the athlete
        // re-reads every reason to stop once it wakes. The first batch has
        // nothing before it to wait behind.
        if chunk > 0 {
            crate::net::pacing::pause();
        }
        if let Some((id, _)) = batch.first() {
            crate::persistence::job_now::set_current(BackgroundJob::ElevationBackfill, id);
        }
        if engine_install() != install {
            return Walk {
                outcome,
                stopped: Some(Stopped::Superseded),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }
        if !still_signed_in() {
            return Walk {
                outcome,
                stopped: Some(Stopped::SignedOut),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }
        // Read before every batch, not only before the walk: a pass that
        // loses the network half way through would otherwise spend the rest
        // of its queue discovering that one request at a time. Advisory, so
        // an unset or stale state falls through and the walk carries on.
        if crate::net::connectivity::is_offline() {
            return Walk {
                outcome,
                stopped: Some(Stopped::Offline),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }
        if elevation_backfill_paused() {
            return Walk {
                outcome,
                stopped: Some(Stopped::Paused),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }
        if detection_switched_off() {
            return Walk {
                outcome,
                stopped: Some(Stopped::SwitchedOff),
                refused,
                unasked: queue[chunk * BATCH..].to_vec(),
            };
        }

        let ids: Vec<String> = batch.iter().map(|(id, _)| id.clone()).collect();
        let asked_wide = wide(&ids);
        let (wide_ids, narrow_ids): (Vec<String>, Vec<String>) =
            ids.into_iter().partition(|id| asked_wide.contains(id));
        let mut fetched = Vec::with_capacity(batch.len());
        if !narrow_ids.is_empty() {
            fetched.extend(fetch(&narrow_ids, Ask::Elevation));
        }
        if !wide_ids.is_empty() {
            fetched.extend(fetch(&wide_ids, Ask::Wide));
        }

        // A rejected credential rejects every remaining request too. Spending
        // the rest of the library on 401s helps nobody, so the pass stops and
        // the untouched rows wait for the next one.
        if fetched
            .iter()
            .any(|(_, f)| matches!(f, Fetched::Failed(NetError::Unauthorized)))
        {
            // The tracks answered beside the rejection cost budget already:
            // store whole tracks and splice the altitudes, as the whole-track
            // ask does.
            let sports: std::collections::HashMap<&str, &str> = batch
                .iter()
                .map(|(id, sport)| (id.as_str(), sport.as_str()))
                .collect();
            let mut plan = Plan::default();
            let mut owed: Vec<(String, String)> = Vec::new();
            for (id, result) in fetched {
                if matches!(result, Fetched::Failed(_)) {
                    if let Some(row) = batch.iter().find(|(b, _)| *b == id) {
                        owed.push(row.clone());
                    }
                    continue;
                }
                let ask = if asked_wide.contains(&id) {
                    Ask::Wide
                } else {
                    Ask::Elevation
                };
                plan.sort(id, result, ask, &sports, &mut outcome);
            }
            let (spliced, _, wide) = splice_batch(install, &plan.splice, &plan.wide, &sports);
            let _ = spliced;
            outcome.elevate(wide.spliced);
            outcome.elevate(wide.elevated_ids);
            wide.unavailable_ids
                .into_iter()
                .for_each(|id| outcome.retire(id));
            outcome.elevate(store_batch(
                install,
                &plan.store,
                &plan.states,
                &plan.sources,
                &plan.clocks,
            ));
            refused.append(&mut plan.refused);
            owed.extend_from_slice(&queue[chunk * BATCH + batch.len()..]);
            return Walk {
                outcome,
                stopped: Some(Stopped::Unauthorized),
                refused,
                unasked: owed,
            };
        }

        let sports: std::collections::HashMap<&str, &str> = batch
            .iter()
            .map(|(id, sport)| (id.as_str(), sport.as_str()))
            .collect();

        let mut plan = Plan::default();
        let mut batch_answered = false;
        for (id, result) in fetched {
            let ask = if asked_wide.contains(&id) {
                Ask::Wide
            } else {
                Ask::Elevation
            };
            if plan.sort(id, result, ask, &sports, &mut outcome) {
                consecutive_failures = 0;
                batch_answered = true;
            } else {
                consecutive_failures += 1;
            }
        }

        // A sample count that no longer matches the stored track means
        // intervals.icu re-processed the activity, so its coordinates really
        // did move and the catalogue has to be re-derived from what it holds
        // now. That, and an unreadable answer, are the only reasons a whole
        // track is ever downloaded again.
        let (spliced, mut moved, wide) = splice_batch(install, &plan.splice, &plan.wide, &sports);
        let _ = spliced;
        outcome.elevate(wide.spliced);
        outcome.elevate(wide.elevated_ids);
        wide.unavailable_ids
            .into_iter()
            .for_each(|id| outcome.retire(id));
        moved.append(&mut plan.whole);
        if !moved.is_empty() {
            log::info!(
                "[Elevation] {} tracks need the whole series, asking again",
                moved.len()
            );
            let whole = fetch(&moved, Ask::Track);
            // The same credential rejection as the first ask: none of these
            // tracks was answered about, so none is settled.
            if whole
                .iter()
                .any(|(_, f)| matches!(f, Fetched::Failed(NetError::Unauthorized)))
            {
                refused.append(&mut plan.refused);
                outcome.elevate(store_batch(
                    install,
                    &plan.store,
                    &plan.states,
                    &plan.sources,
                    &plan.clocks,
                ));
                let owed: std::collections::HashSet<&str> =
                    moved.iter().map(String::as_str).collect();
                let mut unasked: Vec<(String, String)> = batch
                    .iter()
                    .filter(|(id, _)| owed.contains(id.as_str()))
                    .cloned()
                    .collect();
                unasked.extend_from_slice(&queue[chunk * BATCH + batch.len()..]);
                return Walk {
                    outcome,
                    stopped: Some(Stopped::Unauthorized),
                    refused,
                    unasked,
                };
            }
            for (id, result) in whole {
                if plan.sort(id, result, Ask::Track, &sports, &mut outcome) {
                    batch_answered = true;
                }
            }
        }
        if count_progress && (batch_answered || crate::net::connectivity::has_link_proof()) {
            count_failures_beside_answers(install, &mut plan.refused);
        }
        refused.append(&mut plan.refused);

        outcome.elevate(store_batch(
            install,
            &plan.store,
            &plan.states,
            &plan.sources,
            &plan.clocks,
        ));
        if count_progress {
            BACKFILL.completed.fetch_add(
                (batch.len() - plan.deferred.len()) as u32,
                Ordering::Relaxed,
            );
        }

        // A refusal speaks for the rest of the queue. What this batch was
        // answered is stored above; the refused tracks and every one behind
        // them stay owed, unasked, until the refusal lifts.
        if !plan.deferred.is_empty() {
            let mut unasked = std::mem::take(&mut plan.deferred);
            unasked.extend_from_slice(&queue[chunk * BATCH + batch.len()..]);
            return Walk {
                outcome,
                stopped: Some(Stopped::Refused {
                    until: plan.refused_until,
                    rate_limited: plan.rate_limited,
                }),
                refused,
                unasked,
            };
        }

        if consecutive_failures >= MAX_CONSECUTIVE_FAILURES {
            return Walk {
                outcome,
                stopped: Some(Stopped::NothingToWorkWith),
                refused,
                unasked: queue[chunk * BATCH + batch.len()..].to_vec(),
            };
        }
    }

    Walk {
        outcome,
        stopped: None,
        refused,
        unasked: Vec::new(),
    }
}
