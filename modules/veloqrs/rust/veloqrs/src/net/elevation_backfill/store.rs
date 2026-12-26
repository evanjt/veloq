//! Storing fetched elevation: the plan, the splice and the wide answers.

use super::*;

/// Count one ask against each track a batch failed with a 5xx, timeout or
/// transport error, and drop the ones that retire from the list to ask again.
///
/// Called only when the link demonstrably works, so the failure is about the
/// track: the batch was answered for at least one other track, or a response
/// to a request outside this pass arrived recently
/// ([`crate::net::connectivity::has_link_proof`]). A batch where nothing is
/// answered and no such response is known is indistinguishable from the
/// connection being down, and counts nothing.
pub(super) fn count_failures_beside_answers(install: u64, refused: &mut Vec<(String, String)>) {
    if refused.is_empty() {
        return;
    }
    let ids: Vec<String> = refused.iter().map(|(id, _)| id.clone()).collect();
    let retired = with_persistent_engine_for(install, |engine| {
        match engine.record_elevation_attempts(&ids, ELEVATION_ATTEMPT_LIMIT) {
            Ok(_) => ids
                .iter()
                .filter(|id| {
                    engine.elevation_state_of_track(id)
                        != Some(crate::persistence::ELEVATION_STATE_UNKNOWN)
                })
                .cloned()
                .collect::<std::collections::HashSet<String>>(),
            Err(e) => {
                log::warn!("[Elevation] failed asks not counted: {}", e);
                std::collections::HashSet::new()
            }
        }
    })
    .unwrap_or_default();
    refused.retain(|(id, _)| !retired.contains(id));
}

/// Count one ask against tracks whose answer arrived and could not be stored.
///
/// The connection is not in question, so no proof of it is needed; a store
/// that fails on every pass retires the track at the limit like any other
/// ask that never settles it.
///
/// A full disk is not the track's fault and freeing space clears it, so it is
/// left uncounted, as a request the network refused is.
pub(super) fn count_local_failure(
    engine: &PersistentEngine,
    ids: &[String],
    cause: &rusqlite::Error,
) {
    if !counts_against_track(cause) {
        return;
    }
    if let Err(e) = engine.record_elevation_attempts(ids, ELEVATION_ATTEMPT_LIMIT) {
        log::warn!("[Elevation] failed store not counted: {}", e);
    }
}

/// Whether a failed store is held against the track it failed on.
pub(super) fn counts_against_track(cause: &rusqlite::Error) -> bool {
    !crate::persistence::is_disk_full(cause)
}

/// What one batch decided to do, before the engine is touched.
#[derive(Default)]
pub(super) struct Plan {
    /// Altitude series to splice onto tracks already stored.
    pub(super) splice: Vec<(String, Vec<f64>)>,
    /// Whole tracks to re-ingest, from the whole-track ask.
    pub(super) store: Vec<(String, Vec<GpsPoint>, String)>,
    /// The series each of `store` carries, recorded once its points land.
    pub(super) sources: Vec<(String, u8)>,
    /// The clock each of `store` carried, stored once its points land.
    pub(super) clocks: Vec<(String, Vec<u32>)>,
    /// Answers to the whole series set, each stored with everything it
    /// carries.
    pub(super) wide: Vec<(String, WideAnswer)>,
    /// Activities the elevation ask could not settle, which the whole track
    /// can.
    pub(super) whole: Vec<String>,
    /// Provenance for activities whose points are not being written.
    pub(super) states: Vec<(String, u8)>,
    /// Asked, and the connection refused. Worth asking again.
    pub(super) refused: Vec<(String, String)>,
    /// Asked, and intervals.icu or the request budget refused. Owed, never
    /// counted, and the walk stops once the batch is stored.
    pub(super) deferred: Vec<(String, String)>,
    /// The latest time a deferral in this batch named, if any did.
    pub(super) refused_until: Option<chrono::DateTime<chrono::Utc>>,
    /// A 429 the retries ran out on was among this batch's refusals.
    pub(super) rate_limited: bool,
}

impl Plan {
    /// Sort one activity's answer into what the store step will do with it.
    /// Returns whether the answer proves the connection is working, which is
    /// what resets the consecutive-failure count.
    pub(super) fn sort(
        &mut self,
        id: String,
        result: Fetched,
        ask: Ask,
        sports: &std::collections::HashMap<&str, &str>,
        outcome: &mut BackfillOutcome,
    ) -> bool {
        let sport = |id: &str| crate::sport::sport_or_unknown(sports.get(id).copied()).to_string();
        match result {
            Fetched::Altitudes(altitudes) => {
                self.splice.push((id, altitudes));
                true
            }
            Fetched::Elevated(points, times) => {
                let sport = sport(&id);
                self.sources.push((
                    id.clone(),
                    elevation_source_of(&points, ElevationSeries::Device),
                ));
                if !times.is_empty() {
                    self.clocks.push((id.clone(), times));
                }
                self.store.push((id, points, sport));
                true
            }
            Fetched::Wide(answer) => {
                self.wide.push((id, answer));
                true
            }
            Fetched::NoAltitude => {
                self.states.push((id.clone(), ELEVATION_STATE_UNAVAILABLE));
                outcome.retire(id);
                true
            }
            Fetched::Empty if ask == Ask::Elevation => {
                // Nothing came back for an ask that left the coordinates out.
                // The whole track tells an activity upstream has no altitude
                // for from one it has nothing for at all.
                self.whole.push(id);
                true
            }
            Fetched::Empty => {
                // The coordinates were asked for and none came back: upstream
                // replied and has nothing for this activity, so it leaves the
                // queue now rather than holding the cutover across passes.
                log::info!("[Elevation] {} answered empty, recorded unavailable", id);
                self.states.push((id.clone(), ELEVATION_STATE_UNAVAILABLE));
                outcome.retire(id);
                true
            }
            Fetched::Failed(e) => match e.failed_ask() {
                // A refusal says nothing about the track or the connection. It
                // is owed, and the walk stops after this batch.
                FailedAsk::Walk => {
                    match e {
                        NetError::Deferred { until } => {
                            self.refused_until =
                                Some(self.refused_until.map_or(until, |u| u.max(until)));
                        }
                        NetError::RateLimited => self.rate_limited = true,
                        _ => {}
                    }
                    let sport = sport(&id);
                    self.deferred.push((id, sport));
                    true
                }
                // A block on the data says nothing about the ground, so it is
                // not a final "no elevation".
                FailedAsk::Withheld => {
                    log::info!("[Elevation] {} withheld by upstream (403)", id);
                    self.states.push((id.clone(), ELEVATION_STATE_WITHHELD));
                    outcome.withhold(id.clone());
                    true
                }
                FailedAsk::Unreachable => {
                    BACKFILL.failed.fetch_add(1, Ordering::Relaxed);
                    log::warn!("[Elevation] {} refused, worth asking again: {}", id, e);
                    let sport = sport(&id);
                    self.refused.push((id, sport));
                    false
                }
                FailedAsk::Answered => {
                    BACKFILL.failed.fetch_add(1, Ordering::Relaxed);
                    log::info!("[Elevation] {} answered, recorded unavailable: {}", id, e);
                    self.states.push((id.clone(), ELEVATION_STATE_UNAVAILABLE));
                    outcome.retire(id);
                    true
                }
            },
        }
    }
}

/// Splice each fetched altitude series onto the track already stored, and
/// store each answer to the whole series set with everything it carries, in
/// one take of the engine.
///
/// Returns how many altitude series landed, the ids whose stored sample count
/// no longer matches upstream, which are the only ones that need the whole
/// track, and what the whole-set answers came to. The splice sets provenance
/// in the same statement, so nothing here goes through
/// `record_elevation_state`.
pub(super) fn splice_batch(
    install: u64,
    splice: &[(String, Vec<f64>)],
    wide: &[(String, WideAnswer)],
    sports: &std::collections::HashMap<&str, &str>,
) -> (u32, Vec<String>, WideStored) {
    if splice.is_empty() && wide.is_empty() {
        return (0, Vec::new(), WideStored::default());
    }
    let (spliced, moved, stored) = with_persistent_engine_for(install, |engine| {
        let mut spliced = 0;
        let mut spliced_ids = Vec::new();
        let mut moved = Vec::new();
        for (id, altitudes) in splice {
            match engine.splice_track_elevation(id, altitudes, ElevationSeries::Device) {
                Ok(true) => {
                    spliced += 1;
                    spliced_ids.push(id.clone());
                }
                Ok(false) => moved.push(id.clone()),
                Err(e) => {
                    log::warn!("[Elevation] splice of {} failed: {}", id, e);
                    count_local_failure(engine, std::slice::from_ref(id), &e);
                }
            }
        }
        let mut stored = store_wide_answers(engine, wide, sports);
        stored.mutated.extend(spliced_ids.iter().cloned());
        stored.spliced = spliced_ids;
        engine.settle_best_efforts_judgement();
        (spliced, moved, stored)
    })
    .unwrap_or_default();
    // Outside the closure, so the reader this wakes is not woken into the
    // engine lock this thread still holds. An in-place splice replaces the
    // points a preview line was drawn from, so it is announced like a re-ingest.
    announce(stored.mutated.clone(), stored.clocked.clone());
    (spliced, moved, stored)
}

/// Re-ingest the elevated tracks and stamp provenance for the whole batch:
/// `states` for every track, `sources` and `clocks` for the tracks
/// re-ingested. Returns the tracks that landed with elevation.
pub(super) fn store_batch(
    install: u64,
    to_store: &[(String, Vec<GpsPoint>, String)],
    states: &[(String, u8)],
    sources: &[(String, u8)],
    clocks: &[(String, Vec<u32>)],
) -> Vec<String> {
    let (stored, mutated, clocked) = with_persistent_engine_for(install, |engine| {
        // The re-ingest upserts the activity row in place, so its date, name
        // and distance survive, and the section_activities links keyed on the
        // id are never cascade-deleted.
        let mut stored = Vec::new();
        let mut mutated = Vec::new();
        let mut clocked = Vec::new();
        let mut all_states = states.to_vec();
        if !to_store.is_empty() {
            drop_series_of_moved_tracks(engine, to_store);
            match engine.add_activities_batch(to_store.to_vec()) {
                Ok(ids) => {
                    stored = to_store.iter().map(|(id, _, _)| id.clone()).collect();
                    mutated = ids;
                    // Provenance follows the points the engine kept, so a track
                    // left flat by an unusable series reads as unavailable.
                    all_states.extend(to_store.iter().map(|(id, points, _)| {
                        (
                            id.clone(),
                            crate::net::tracks::run::elevation_state_of(points),
                        )
                    }));
                    // The re-ingest reset the series to unknown.
                    if let Err(e) = engine.record_elevation_source(sources) {
                        log::warn!("[Elevation] series not recorded: {}", e);
                    }
                    for (id, times) in clocks {
                        match engine.store_track_series(id, &[], Some(times)) {
                            Ok(true) => clocked.push(id.clone()),
                            Ok(false) => {}
                            Err(e) => log::warn!("[Elevation] clock of {} not stored: {}", id, e),
                        }
                    }
                    if !clocked.is_empty() {
                        engine.backfill_section_performance_cache();
                    }
                }
                Err(e) => {
                    log::warn!("[Elevation] batch store failed: {}", e);
                    let ids: Vec<String> = to_store.iter().map(|(id, _, _)| id.clone()).collect();
                    count_local_failure(engine, &ids, &e);
                }
            }
        }

        if let Err(e) = engine.record_elevation_state(&all_states) {
            log::warn!("[Elevation] provenance not recorded: {}", e);
        }
        engine.settle_best_efforts_judgement();
        (stored, mutated, clocked)
    })
    .unwrap_or_default();

    // Outside the closure, so the reader this wakes is not woken into the
    // engine lock this thread still holds. A splice replaces a stored track,
    // so every preview line drawn from one is stale until its reader is told.
    announce(mutated, clocked);
    stored
}

/// Drop the stored series of every track about to be replaced by one of
/// another length. They address the points the track is losing, and nothing
/// else would ever take them out: the stream pass lists only an activity with
/// no series at all.
pub(super) fn drop_series_of_moved_tracks(
    engine: &PersistentEngine,
    to_store: &[(String, Vec<GpsPoint>, String)],
) {
    let ids: Vec<String> = to_store.iter().map(|(id, _, _)| id.clone()).collect();
    let held = engine.track_point_counts(&ids);
    for (id, points, _) in to_store {
        if held.get(id).is_some_and(|&n| n != points.len())
            && let Err(e) = engine.drop_activity_streams(id)
        {
            log::warn!("[Elevation] series of moved {} not dropped: {}", id, e);
        }
    }
}

/// Tell readers what a store step changed, once the engine lock is let go.
pub(super) fn announce(mutated: Vec<String>, clocked: Vec<String>) {
    if !mutated.is_empty() {
        crate::observer::notify(Announcement::GpsTracksMutated(mutated));
    }
    if !clocked.is_empty() {
        crate::observer::notify(Announcement::TimeStreamsStored(clocked));
    }
}

/// What storing a batch's answers to the whole series set came to.
#[derive(Debug, Default)]
pub(super) struct WideStored {
    /// Tracks elevated.
    pub(super) elevated: u32,
    /// Tracks upstream has no altitude for.
    pub(super) unavailable: u32,
    /// The ids behind `elevated`.
    pub(super) elevated_ids: Vec<String>,
    /// The ids behind `unavailable`.
    pub(super) unavailable_ids: Vec<String>,
    /// Tracks whose altitudes were spliced in place, named for the run.
    pub(super) spliced: Vec<String>,
    /// Tracks replaced with another, to announce.
    pub(super) mutated: Vec<String>,
    /// Tracks whose clock landed, to announce.
    pub(super) clocked: Vec<String>,
}

/// Store each answer to the whole series set with everything it carries,
/// inside the caller's take of the engine.
///
/// Each track's writes end with the one that takes it out of this queue, so
/// an interrupted store leaves the track owed and the next pass asks again,
/// rather than leaving elevation that arrived without its series:
///
/// - A track of the stored length takes the elevation, the series and the
///   clock in one transaction.
/// - A track of another length is upstream having re-processed the activity.
///   Its old series are dropped, the track is replaced, the new series and
///   clock land in its index space, and the provenance is recorded last,
///   since the replace leaves it unknown.
/// - A track upstream has no altitude for keeps its points, takes the series
///   when they address them, and is then recorded as unavailable.
///
/// An answer that carried no series the store keeps settles the stream pass's
/// ask for that activity, which would get the same answer.
pub(super) fn store_wide_answers(
    engine: &mut PersistentEngine,
    answers: &[(String, WideAnswer)],
    sports: &std::collections::HashMap<&str, &str>,
) -> WideStored {
    use crate::net::stream_backfill::STREAM_ATTEMPT_LIMIT;
    use crate::persistence::ELEVATION_STATE_UNAVAILABLE;
    let mut elevated = Vec::new();
    let mut unavailable = Vec::new();
    let mut mutated = Vec::new();
    let mut clocked = Vec::new();
    {
        for (id, answer) in answers {
            let stored = (|| -> SqlResult<(bool, bool)> {
                let settle = |engine: &PersistentEngine| {
                    if answer.streams.is_empty() {
                        engine.settle_stream_backfill(id, STREAM_ATTEMPT_LIMIT)
                    } else {
                        Ok(())
                    }
                };
                if answer.has_altitude() {
                    if let Some(clock) = engine.splice_track_elevation_with_series(
                        id,
                        &answer.altitude,
                        ElevationSeries::Device,
                        &answer.streams,
                        answer.clock.to_store(),
                    )? {
                        settle(engine)?;
                        mutated.push(id.clone());
                        return Ok((true, clock));
                    }
                    if answer.latlng.len() >= 2 {
                        let points = answer.points();
                        let state = crate::net::tracks::run::elevation_state_of(&points);
                        let source = elevation_source_of(&points, ElevationSeries::Device);
                        let sport =
                            crate::sport::sport_or_unknown(sports.get(id.as_str()).copied());
                        engine.drop_activity_streams(id)?;
                        // The pass that calls this settles the judgement once it ends.
                        mutated.extend(engine.add_activity(
                            id.clone(),
                            points,
                            sport.to_string(),
                        )?);
                        let clock = engine.store_track_series(
                            id,
                            &answer.streams,
                            answer.clock.to_store(),
                        )?;
                        settle(engine)?;
                        engine.record_elevation_source(&[(id.clone(), source)])?;
                        engine.record_elevation_state(&[(id.clone(), state)])?;
                        return Ok((true, clock));
                    }
                }
                let held = engine.track_point_counts(std::slice::from_ref(id));
                let clock = if held.get(id) == Some(&answer.latlng.len()) {
                    let clock =
                        engine.store_track_series(id, &answer.streams, answer.clock.to_store())?;
                    settle(engine)?;
                    clock
                } else {
                    // The series address a track this device does not hold,
                    // which is the stream pass's own reason to count an ask.
                    engine.record_stream_backfill_attempt(id)?;
                    false
                };
                engine.record_elevation_state(&[(id.clone(), ELEVATION_STATE_UNAVAILABLE)])?;
                Ok((false, clock))
            })();
            match stored {
                Ok((true, clock)) => {
                    elevated.push(id.clone());
                    if clock {
                        clocked.push(id.clone());
                    }
                }
                Ok((false, clock)) => {
                    unavailable.push(id.clone());
                    if clock {
                        clocked.push(id.clone());
                    }
                }
                Err(e) => {
                    log::warn!("[Elevation] store of {} failed, left owed: {}", id, e);
                    count_local_failure(engine, std::slice::from_ref(id), &e);
                }
            }
        }
    }
    if !clocked.is_empty() {
        engine.backfill_section_performance_cache();
    }
    WideStored {
        elevated: elevated.len() as u32,
        unavailable: unavailable.len() as u32,
        elevated_ids: elevated,
        unavailable_ids: unavailable,
        spliced: Vec::new(),
        mutated,
        clocked,
    }
}
