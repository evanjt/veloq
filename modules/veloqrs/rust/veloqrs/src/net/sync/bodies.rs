use super::*;

/// What an activity upstream has no intervals for is stored as.
pub(super) const NO_INTERVALS_BODY: &str = r#"{"icu_intervals":[]}"#;

/// Fetch the interval body of every activity that has none.
///
/// `sync_activity_intervals` is demand-driven: the detail screen asks the
/// first time it is opened, so an activity never opened online shows no lap
/// table offline and nothing says the laps were simply never downloaded. The
/// sweep asks through the bulk endpoint, which answers the detail body with
/// the intervals, so a library owing a body for every activity, as an upgrade
/// to interval bodies does, costs one request per 200 activities rather than
/// one each.
///
/// The queue is derived from SQLite rather than stored: an id whose body
/// landed leaves it, so a sweep killed halfway resumes by re-deriving what is
/// still missing and needs no checkpoint. Backfill lane, so the sweep steps
/// aside for a tapped screen.
pub(super) async fn sync_interval_bodies(
    install: u64,
    source: &impl Source,
    cancelled: &(dyn Fn() -> bool + Sync),
    progress: &(dyn Fn(u32, u32) + Sync),
) -> Result<(), NetError> {
    // A failed read must not read as "nothing missing": that would report a
    // sweep that fetched nothing as a success and leave the athlete with an
    // empty lap table and no error anywhere.
    let missing = crate::persistence::with_persistent_engine_blocking(|engine| {
        engine.activities_missing_interval_bodies()
    })
    .await
    .ok_or(NetError::EngineClosed)?
    .map_err(|e| NetError::storage("interval queue read failed", &e))?;

    let owed_total = u32::try_from(missing.len()).unwrap_or(u32::MAX);
    progress(0, owed_total);
    if missing.is_empty() {
        return Ok(());
    }
    let owed = upstream_pairs(install, missing.clone()).await?;
    // An id with nothing upstream to ask for is handled by being skipped, so a
    // run of them still reaches the total.
    let skipped = missing.len() - owed.len();
    let report = |handled: usize| {
        progress(
            u32::try_from(skipped + handled).unwrap_or(u32::MAX),
            owed_total,
        )
    };

    let pass = fetch_bodies_in_bulk(
        install,
        source,
        &owed,
        Dispatch::from(Lane::Backfill),
        cancelled,
        &report,
    )
    .await?;
    let mut last_error = pass.error;
    let mut handled = pass.handled;
    for unsettled in pass.unsettled {
        if cancelled() {
            return Ok(());
        }
        match fetch_one_interval_body(
            install,
            source,
            &unsettled.activity_id,
            &unsettled.upstream,
            Lane::Backfill,
        )
        .await
        {
            Ok(()) => {}
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e @ (NetError::Storage(_) | NetError::StorageFull(_) | NetError::EngineClosed)) => {
                return Err(e);
            }
            // A refusal speaks for every activity after this one. A 404, a
            // 410, a 422 or a 5xx is about this one, and the walk goes on.
            Err(e) if e.is_refusal() => return Err(e),
            Err(e) => {
                let reason =
                    super::service::sync_end(Some(SyncFailure::from(&e).reason), false, false);
                SYNC_SERVICE.note_body_failed(&unsettled.activity_id, reason.token());
                last_error = Some(e);
            }
        }
        handled += 1;
        report(handled);
    }

    match last_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Each key paired with the id a URL upstream names it by, in the order given.
/// A device-minted key no upload has named is left out, since upstream has no
/// such activity to ask for.
pub(super) async fn upstream_pairs(
    install: u64,
    keys: Vec<String>,
) -> Result<Vec<(String, String)>, NetError> {
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        let stored = engine.intervals_ids(&keys);
        keys.into_iter()
            .filter_map(|key| {
                let upstream = stored.get(&key).cloned()?;
                Some((key, upstream))
            })
            .collect::<Vec<_>>()
    })
    .await
    .ok_or(NetError::EngineClosed)
}

/// The smallest chunk a timed-out bulk request is halved down to. Below it a
/// link that cannot carry the answer is failing on its own, not on the size.
pub(super) const BULK_BODIES_FLOOR: usize = 25;

/// An owed activity the bulk answer did not settle: the answer left it out,
/// or carried it with no `icu_intervals` field.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct UnsettledBodies {
    pub(super) activity_id: String,
    pub(super) upstream: String,
    /// The answer carried its detail body and it was stored.
    pub(super) detail_stored: bool,
}

/// What a bulk pass did.
#[derive(Debug, Default)]
pub(super) struct BulkPass {
    /// Activities whose chunk ended, however it ended, less the unsettled.
    pub(super) handled: usize,
    /// What only a single request can settle.
    pub(super) unsettled: Vec<UnsettledBodies>,
    /// The last failure that left a chunk owed, so the step is not reported
    /// complete while bodies are still missing.
    pub(super) error: Option<NetError>,
}

/// Fetch and store the detail and interval bodies of `owed`, given as
/// `(key, upstream id)`, through the bulk endpoint, at most
/// [`endpoints::BULK_ACTIVITIES_MAX`] a request.
///
/// The one owner of a bulk body fetch: the interval sweep and the first-use
/// readying both come through here. A chunk that does not come back, which is
/// a timeout on a weak link far more often than an outage, is halved and asked
/// again, down to [`BULK_BODIES_FLOOR`], and the smaller size holds for the
/// rest of the pass since the link is still the same link. A refused
/// credential or a write that fails ends the pass; any other failure leaves
/// that chunk owed and moves on. `handled` is told the running count of
/// activities whose chunk has ended.
pub(super) async fn fetch_bodies_in_bulk(
    install: u64,
    source: &impl Source,
    owed: &[(String, String)],
    dispatch: Dispatch,
    cancelled: &(dyn Fn() -> bool + Sync),
    handled: &(dyn Fn(usize) + Sync),
) -> Result<BulkPass, NetError> {
    let mut pass = BulkPass::default();
    let mut size = endpoints::BULK_ACTIVITIES_MAX;
    let mut start = 0;
    while start < owed.len() {
        if cancelled() {
            return Ok(pass);
        }
        let chunk = &owed[start..(start + size).min(owed.len())];
        let upstream: Vec<String> = chunk.iter().map(|(_, id)| id.clone()).collect();
        match source.activity_bodies_in_bulk(&upstream, dispatch).await {
            Ok(items) => {
                let answer = match_bulk_answer(chunk, items);
                store_bulk_bodies(install, answer.details, answer.intervals).await?;
                pass.handled += chunk.len() - answer.unsettled.len();
                pass.unsettled.extend(answer.unsettled);
                if let Some(e) = answer.mismatch {
                    pass.error = Some(e);
                }
            }
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if e.is_refusal() => return Err(e),
            Err(NetError::Transport(e)) if chunk.len() > BULK_BODIES_FLOOR => {
                size = (chunk.len() / 2).max(BULK_BODIES_FLOOR);
                log::info!(
                    "[Sync] a bulk body request for {} activities did not come back ({e}); asking {size} at a time",
                    chunk.len()
                );
                continue;
            }
            // At the floor the link is not carrying anything, so the rest of
            // the pass would fail the same way and is left for the next sync.
            Err(e @ NetError::Transport(_)) => {
                pass.error = Some(e);
                return Ok(pass);
            }
            Err(e) => {
                pass.handled += chunk.len();
                pass.error = Some(e);
            }
        }
        start += chunk.len();
        handled(pass.handled);
    }
    Ok(pass)
}

/// One bulk answer matched to the chunk that asked for it.
#[derive(Debug, Default)]
pub(super) struct MatchedAnswer {
    /// `(key, date, body)` for each item in the detail form.
    pub(super) details: Vec<(String, i64, String)>,
    /// `(key, body)` for each item that carried an interval body, a null one
    /// included.
    pub(super) intervals: Vec<(String, String)>,
    pub(super) unsettled: Vec<UnsettledBodies>,
    /// Set when the answer named an id the chunk did not ask for.
    pub(super) mismatch: Option<NetError>,
}

/// Match a bulk answer to `chunk` by id, since the answer is sorted by id and
/// not by the order asked.
///
/// An item counts as a detail body only in the detail form, which a stub for
/// an activity the server cannot share is not. An item with no `icu_intervals`
/// field is left for the single request to settle, as is an id the answer left
/// out, but only when the answer's ids are a subset of those asked: an answer that
/// names an id nobody asked for is not this request's answer, so nothing it
/// omits is taken as absent.
pub(super) fn match_bulk_answer(
    chunk: &[(String, String)],
    items: Vec<endpoints::BulkActivityBodies>,
) -> MatchedAnswer {
    let mut keys_by_upstream: HashMap<&str, Vec<&str>> = HashMap::new();
    for (key, upstream) in chunk {
        keys_by_upstream
            .entry(upstream.as_str())
            .or_default()
            .push(key.as_str());
    }
    let mut answer = MatchedAnswer::default();
    let mut answered: HashSet<String> = HashSet::new();
    let mut strays = 0usize;
    for item in items {
        let Some(keys) = keys_by_upstream.get(item.id.as_str()) else {
            strays += 1;
            continue;
        };
        let date = detail_form_date(&item.detail);
        for key in keys {
            if let Some(date) = date {
                answer
                    .details
                    .push((key.to_string(), date, item.detail.clone()));
            }
            match &item.intervals {
                Some(body) => answer.intervals.push((key.to_string(), body.clone())),
                None => answer.unsettled.push(UnsettledBodies {
                    activity_id: key.to_string(),
                    upstream: item.id.clone(),
                    detail_stored: date.is_some(),
                }),
            }
        }
        answered.insert(item.id);
    }
    if strays > 0 {
        log::warn!("[Sync] a bulk answer named {strays} activities that were not asked for");
        answer.mismatch = Some(NetError::Decode(format!(
            "bulk answer named {strays} activities not asked for"
        )));
        return answer;
    }
    for (key, upstream) in chunk {
        if !answered.contains(upstream) {
            answer.unsettled.push(UnsettledBodies {
                activity_id: key.clone(),
                upstream: upstream.clone(),
                detail_stored: false,
            });
        }
    }
    answer
}

/// The start of a body as epoch seconds when it is the detail form, the one
/// carrying `icu_athlete_id`, as `GET /activity/{id}` answers it. A list row
/// or a stub is `None`.
pub(super) fn detail_form_date(body: &str) -> Option<i64> {
    let record = serde_json::from_str::<ActivityRecord>(body).ok()?;
    if !record.is_detail() {
        return None;
    }
    start_date_to_timestamp(record.start_date_local.as_deref())
}

/// Store one bulk answer's bodies in one engine call. The detail bodies go
/// first: the interval sweep's queue is the missing interval bodies, so a
/// write that stops between the two leaves the activity owed and both are
/// fetched again.
pub(super) async fn store_bulk_bodies(
    install: u64,
    details: Vec<(String, i64, String)>,
    intervals: Vec<(String, String)>,
) -> Result<(), NetError> {
    if details.is_empty() && intervals.is_empty() {
        return Ok(());
    }
    let announced = details
        .iter()
        .map(|(id, _, _)| ("activity_detail", id.clone()))
        .chain(intervals.iter().map(|(id, _)| ("intervals", id.clone())))
        .collect();
    store_bodies_or_fail(install, announced, move |engine| {
        engine.store_activity_detail_bodies(&details)?;
        engine.set_interval_bodies(&intervals)
    })
    .await
}

/// Fetch one activity's interval body through the single endpoint and store
/// it. A 404, 410 or 422 is the server answering that it has none to give, and
/// is stored as `NO_INTERVALS_BODY` so the queue, derived from the missing
/// rows, does not ask again on every sync.
pub(super) async fn fetch_one_interval_body(
    install: u64,
    source: &impl Source,
    activity_id: &str,
    upstream: &str,
    lane: Lane,
) -> Result<(), NetError> {
    let body = match source.intervals_body(upstream, lane.into()).await {
        Ok(body) => body,
        Err(e) if e.is_absent_answer() => {
            log::info!("[Sync] intervals for {activity_id} not found upstream; recorded as none");
            NO_INTERVALS_BODY.to_string()
        }
        Err(e) => return Err(e),
    };
    let id = activity_id.to_string();
    store_body_or_fail(install, "intervals", id.clone(), move |engine| {
        engine.set_interval_body(&id, &body)
    })
    .await
}

/// Persist the athlete's history summary. It spans all history, not the synced
/// window, so the timeline slider knows how far back it may reach and how much
/// a widening would download. One request answers both.
pub(super) async fn sync_activity_history_summary(
    install: u64,
    source: &impl Source,
) -> Result<crate::persistence::activity::CensusOutcome, NetError> {
    let athlete_id = source.account();
    let today = chrono::Local::now().date_naive().to_string();
    let summary = source.census(&today, SYNC_REQUEST).await?;

    // The same pull that answers the timeline slider is the census. A request
    // that errored never reaches here, and an empty list is indistinguishable
    // from an athlete who deleted everything, so the reconcile refuses one.
    let census = summary.ids();
    let entries = summary.entries.clone();
    let athlete = athlete_id.to_string();
    let run_key = SYNC_SERVICE.run_key();
    let mut outcome = crate::persistence::activity::CensusOutcome::default();
    if !census.is_empty() {
        outcome = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
            // Recorded before the reconcile, so a census that removes rows has
            // already said what it carries: the two read the same pull and the
            // coverage table is what the next sync diffs against.
            engine.record_activity_census(&athlete, &entries)?;
            let outcome = engine.reconcile_census_for_run(&census, &today, run_key.as_ref());
            if !outcome.removed.is_empty() {
                log::info!(
                    "[Sync] {} activities left intervals.icu and were removed",
                    outcome.removed.len()
                );
            }
            Ok::<_, rusqlite::Error>(outcome)
        })
        .await
        .ok_or(NetError::EngineClosed)?
        .map_err(|e| NetError::storage("activity census write failed", &e))?;
        SYNC_SERVICE.note_census(&outcome);
    }

    let Some(oldest) = summary.oldest else {
        // No activities at all: nothing to record, and writing an empty
        // counts object would read as a real answer of zero everywhere.
        return Ok(outcome);
    };
    let counts = match serde_json::to_string(&summary.counts_by_year) {
        Ok(json) => json,
        Err(e) => {
            log::warn!("[Sync] year counts encode failed: {}", e);
            String::new()
        }
    };
    crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        if let Err(e) = engine.set_setting(OLDEST_ACTIVITY_DATE_KEY, &oldest) {
            log::warn!("[Sync] oldest activity date write failed: {}", e);
        }
        if !counts.is_empty()
            && let Err(e) = engine.set_setting(ACTIVITY_YEAR_COUNTS_KEY, &counts)
        {
            log::warn!("[Sync] year counts write failed: {}", e);
        }
    })
    .await
    .ok_or(NetError::EngineClosed)?;
    Ok(outcome)
}

/// How many days of wellness a targeted refresh pulls. Only the last fortnight
/// can have changed in a way a screen or a widget shows, and the upsert is
/// keyed on date, so the narrow window merges into the year a full sync stored.
pub(crate) const WELLNESS_REFRESH_DAYS: i64 = 14;

/// Settings key holding the wellness window intervals.icu last answered for
/// the default sync, as `athlete|from|through`. Upstream keeps no row for a
/// day it has no data for, so a stored row cannot say a day was asked. The
/// `__` prefix keeps it out of a record backup, which carries no wellness
/// rows, and a clear takes it with the rows.
pub(crate) const WELLNESS_ANSWERED_KEY: &str = "__wellness_answered";
