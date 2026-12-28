use super::*;

/// How long a stored athlete profile stays current for the default sync.
///
/// The profile and the sport settings it carries change when the athlete
/// edits them on intervals.icu, which is rare, and nothing tells the app when
/// they do. So an edit reaches the device within this, or at once on a pull
/// to refresh or a saved recording, which force the request.
pub(super) const PROFILE_MAX_AGE_SECS: i64 = 6 * 60 * 60;

/// Whether the default sync owes the athlete body: forced, none stored for
/// this athlete, or the stored one written `PROFILE_MAX_AGE_SECS` or more ago.
/// A write time ahead of `now` is a clock set back, and counts as owed rather
/// than holding the profile until the clock catches up.
pub(super) fn profile_owed(fetched_at: Option<i64>, now: i64, force: bool) -> bool {
    force || fetched_at.is_none_or(|at| at > now || now - at >= PROFILE_MAX_AGE_SECS)
}

/// [`profile_owed`] over the stored profile, read off the write lock.
pub(super) fn profile_is_owed(athlete_id: &str, force: bool) -> bool {
    if force {
        return true;
    }
    let fetched_at =
        with_reader(|conn| crate::persistence::fitness::profile_fetched_at(conn, athlete_id))
            .ok()
            .flatten();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64);
    profile_owed(fetched_at, now, false)
}

/// Persist the athlete profile and the sport settings its body carries.
///
/// `GET /athlete/{id}` holds the same per-sport entries `/sport-settings`
/// answers, measured equal but for `mmp_model`, which only the athlete body
/// fills in. So one request serves both. A body without them falls back to
/// their own endpoint, because a profile stored without sport settings is
/// never current and would be asked for on every run.
///
/// An answer that is not the athlete's own, or sport settings that are not a
/// list, fails the step before anything is written. The stored profile is what
/// every reader of FTP and zones sees until a valid answer replaces it.
pub(super) async fn sync_athlete(install: u64, source: &impl Source) -> Result<(), NetError> {
    let body = source.athlete_body(PROFILE_SLICE).await?;
    if !is_athlete_body(&body, source.account()) {
        return Err(NetError::Decode(
            "athlete body is not a profile for this athlete".into(),
        ));
    }
    let sport_settings = match embedded_sport_settings(&body) {
        Some(settings) => settings,
        None => {
            let settings = source.sport_settings_body(PROFILE_SLICE).await?;
            if !is_json_array(&settings) {
                return Err(NetError::Decode("sport settings body is not a list".into()));
            }
            settings
        }
    };
    // The fitness and fatigue days change rarely and default to 42 and 7, so
    // a failed read keeps whatever was stored rather than failing the profile.
    let fitness_model_events = source
        .fitness_model_events_body(PROFILE_SLICE)
        .await
        .inspect_err(|e| log::warn!("[Sync] fitness model events fetch failed: {}", e))
        .ok()
        .filter(|body| is_json_array(body));
    // A dropped write leaves the previous athlete's profile, FTP and zones
    // standing with nothing to say so, and the step above counts as done. The
    // helper reports all three outcomes, so this needs no mapping of its own.
    store_body_or_fail(install, "athlete profile", String::new(), move |engine| {
        // The settings first: the profile's write time is what the gate
        // reads, so a profile never stands current without its settings.
        engine.set_sport_settings(&sport_settings)?;
        if let Some(events) = &fitness_model_events {
            engine.set_setting(
                crate::persistence::settings_keys::FITNESS_MODEL_EVENTS,
                events,
            )?;
        }
        engine.set_athlete_profile(&body)
    })
    .await
}

/// The `sportSettings` array an athlete body carries, as JSON, or `None` when
/// the body has none.
pub(super) fn embedded_sport_settings(body: &str) -> Option<String> {
    let body: serde_json::Value = serde_json::from_str(body).ok()?;
    let settings = body.get("sportSettings")?;
    settings.is_array().then(|| settings.to_string())
}

/// Whether `body` is a JSON object whose `id` is `athlete_id`. The profile
/// gate reads a stored profile as current only when its id matches the
/// athlete, and the account's id comes from the same `id` field, so a body
/// that fails this is refused rather than stored in place of a good one.
pub(super) fn is_athlete_body(body: &str, athlete_id: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body)
        .is_ok_and(|v| v.get("id").and_then(serde_json::Value::as_str) == Some(athlete_id))
}

/// Whether `body` parses as a JSON array.
pub(super) fn is_json_array(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body).is_ok_and(|v| v.is_array())
}

/// `start_date_local` as epoch seconds. intervals.icu sends local wall-clock
/// with no zone, which is how the rest of the app already treats it.
pub(crate) fn start_date_to_timestamp(start_date_local: Option<&str>) -> Option<i64> {
    let raw = start_date_local?;
    let trimmed = raw.split('.').next().unwrap_or(raw);
    chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S")
        .ok()
        .map(|dt| dt.and_utc().timestamp())
}

/// One requested range and the fetched activity ids it may store.
#[derive(Debug, Clone)]
pub(super) struct ActivityWindow {
    pub(super) range: (String, String),
    pub(super) eligible_ids: Option<HashSet<String>>,
}

/// The date windows the activity pull owes, newest first.
///
/// Read after the census step, because the census is its input: it says which
/// days inside the span the device does not already hold. `None` is the
/// census being unable to answer, which is a fresh install or a failed read,
/// and then the fixed window is what runs, exactly as before it existed.
///
/// When the stored bodies were fetched with another field set than this
/// build asks for, the plan also refetches every stored activity once. The
/// census cannot say so: it tracks what changed upstream, and a field the
/// request newly names changed nothing there.
pub(super) async fn owed_activity_windows(
    athlete_id: &str,
    census_succeeded: bool,
) -> ActivityPlan {
    let newest = chrono::Local::now().date_naive();
    let oldest = newest - chrono::Duration::days(ACTIVITY_DAYS);
    let default_span = (oldest.to_string(), newest.to_string());
    let fixed = || ActivityPlan {
        windows: vec![ActivityWindow {
            range: default_span.clone(),
            eligible_ids: None,
        }],
        fields: None,
        owed_from: None,
    };
    if !census_succeeded {
        return fixed();
    }

    // The span reaches back to the oldest day the athlete asked the device to
    // hold, which a restored record carries, so rides the census names there
    // and no body stores are owed like those of the default window.
    let held = crate::error::with_reader(|conn| {
        crate::persistence::activities::pooled::activity_window_oldest(conn, athlete_id)
    })
    .ok();
    let whole = match held {
        Some(held) if held < default_span.0 => (held, default_span.1.clone()),
        _ => default_span.clone(),
    };

    let owed = {
        let athlete = athlete_id.to_string();
        let (oldest, newest) = whole.clone();
        crate::persistence::with_persistent_engine_blocking(move |engine| {
            let mut dates = engine.owed_dates_in_window(&athlete, &oldest, &newest)?;
            let fetched = engine.fetched_activity_days(&athlete)?;
            let fields = engine
                .get_setting(crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS)
                .map_err(|e| log::warn!("[Sync] field set read failed: {e}"))
                .ok()?;
            dates.sort();
            dates.dedup();
            Some((dates, fetched, fields))
        })
        .await
        .flatten()
    };
    let Some((dates, fetched, stored_fields)) = owed else {
        return fixed();
    };
    let mut old_ids: BTreeMap<String, HashSet<String>> = BTreeMap::new();
    let mut old_changes = BTreeSet::new();
    for (day, id, changed) in &fetched {
        if *day < whole.0 && *changed {
            old_changes.insert(day.clone());
            old_ids.entry(day.clone()).or_default().insert(id.clone());
        }
    }
    let old_changes: Vec<_> = old_changes.into_iter().collect();
    let mut windows: Vec<_> = owed_windows(&dates)
        .into_iter()
        .map(|range| ActivityWindow {
            range,
            eligible_ids: None,
        })
        .collect();
    windows.extend(owed_runs(&old_changes).into_iter().map(|range| {
        let eligible_ids = old_ids
            .range(range.0.clone()..=range.1.clone())
            .flat_map(|(_, ids)| ids.iter().cloned())
            .collect();
        ActivityWindow {
            range,
            eligible_ids: Some(eligible_ids),
        }
    }));
    windows.sort_by(|left, right| right.range.1.cmp(&left.range.1));

    // Behind everything the census owes, so the head is still the newest
    // owed window and a refetch never delays a new ride.
    let current = crate::net::intervals::wire::stored_activity_fields();
    let fields = (stored_fields.as_deref() != Some(current.as_str())).then_some(current);
    if fields.is_some() {
        let covered: BTreeSet<String> = fetched
            .iter()
            .filter(|(day, id, _)| {
                dates.binary_search(day).is_ok()
                    || old_ids.get(day).is_some_and(|ids| ids.contains(id))
            })
            .map(|(_, id, _)| id.clone())
            .collect();
        windows.extend(refetch_windows(&fetched, &covered));
    }
    // From what the census owes and not from the refetch: a field set this
    // build newly asks for changed nothing upstream.
    let owed_from = [dates.first(), old_changes.first()]
        .into_iter()
        .flatten()
        .min()
        .cloned();
    ActivityPlan {
        windows,
        fields,
        owed_from,
    }
}

/// The windows a launch sync asks for, and the field set to record once every
/// one of them has landed.
#[derive(Debug)]
pub(super) struct ActivityPlan {
    pub(super) windows: Vec<ActivityWindow>,
    /// The build's field set when the stored bodies were fetched with another,
    /// so the windows include a refetch of every stored activity.
    pub(super) fields: Option<String>,
    /// The oldest day the census owes a download for, `YYYY-MM-DD`: an
    /// activity added, or one edited upstream since it was fetched. Fitness
    /// and form move from that day on. `None` when nothing is owed or the
    /// census could not answer.
    pub(super) owed_from: Option<String>,
}

/// The widest span one refetch window covers, in days.
///
/// The census owes nothing on a library it agrees with, so a refetch is every
/// stored activity at once. One request for all of them would carry the whole
/// history in a single body, and one per run of days would be a request per
/// ride for someone who rides every other day. The launch window is ninety
/// days, so this asks for no more per request than a first launch does.
pub(super) const REFETCH_SPAN_DAYS: i64 = 90;

/// Windows over every fetched activity not already covered, each limited to
/// the ids it refetches, newest first.
///
/// Limited to those ids because the span also holds activities this device
/// never downloaded, and storing them would mark them fetched without the
/// athlete having asked for that range. A day that does not parse is its own
/// window, as in `owed_runs`.
pub(super) fn refetch_windows(
    fetched: &[(String, String, bool)],
    covered: &BTreeSet<String>,
) -> Vec<ActivityWindow> {
    let mut days: Vec<(&str, &str)> = fetched
        .iter()
        .filter(|(_, id, _)| !covered.contains(id))
        .map(|(day, id, _)| (day.as_str(), id.as_str()))
        .collect();
    days.sort();
    let mut windows: Vec<ActivityWindow> = Vec::new();
    let mut first: Option<chrono::NaiveDate> = None;
    for (day, id) in days {
        let parsed = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok();
        let continues = match (parsed, first) {
            (Some(today), Some(start)) => (today - start).num_days() < REFETCH_SPAN_DAYS,
            _ => false,
        };
        match windows.last_mut() {
            Some(window) if continues => {
                window.range.1 = day.to_string();
                if let Some(ids) = window.eligible_ids.as_mut() {
                    ids.insert(id.to_string());
                }
            }
            _ => {
                windows.push(ActivityWindow {
                    range: (day.to_string(), day.to_string()),
                    eligible_ids: Some(HashSet::from([id.to_string()])),
                });
                first = parsed;
            }
        }
    }
    windows.reverse();
    windows
}

/// Record that the stored bodies carry `fields`, once every window of the
/// refetch landed. A write that fails leaves the old set, so the next sync
/// refetches again rather than reading as done.
pub(super) async fn record_activity_fields(install: u64, fields: String) {
    let written = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.set_setting(
            crate::persistence::settings_keys::ACTIVITY_BODY_FIELDS,
            &fields,
        )
    })
    .await;
    if let Some(Err(e)) = written {
        log::warn!("[Sync] field set write failed: {e}");
    }
}

/// Persist the given activity windows: aggregate metrics for Rust, plus the
/// untyped body per activity for the screens. No GPS required, so activities
/// that never reach the `activities` table still show up in the feed.
///
/// `perform_sync` calls this twice, the head window and then the rest, so the
/// repair sweep runs per call rather than per sync. The head's rows are what
/// the feed reads first and an activity that lost its metrics row is absent
/// from every aggregate until something fills it. The sweep's ordinary answer
/// is an empty list, so the second call costs one indexed read.
pub(super) async fn sync_activity_windows(
    install: u64,
    source: &impl Source,
    windows: &[ActivityWindow],
    dispatch: Dispatch,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    let mut stored = false;
    // A window whose request did not come back is asked as halves, and the
    // span that worked holds for the rest of the pass, since the link is the
    // same link. Newest first, so the stack is loaded in reverse.
    let mut pending: Vec<ActivityWindow> = windows.iter().rev().cloned().collect();
    let mut held: Option<i64> = None;
    while let Some(window) = pending.pop() {
        if cancelled() {
            break;
        }
        if let Some((newer, rest)) = held.and_then(|days| cut_window(&window, days)) {
            pending.push(rest);
            pending.push(newer);
            continue;
        }
        // The outcome is dropped because the loop's own gate owns the terminal
        // state: an abandoned window is followed by a step check that finishes
        // the job unsuccessfully, so reporting it twice would say nothing new.
        match sync_planned_activity_window(install, source, &window, None, dispatch, cancelled)
            .await
        {
            Ok(outcome) => stored |= outcome == WindowOutcome::Stored,
            Err(NetError::Transport(reason)) => {
                let Some((newer, older)) = split_window(&window) else {
                    return Err(NetError::Transport(reason));
                };
                log::info!(
                    "[Sync] an activity request for {} to {} did not come back ({reason}); asking it in halves",
                    window.range.0,
                    window.range.1
                );
                held = window_days(&newer);
                pending.push(older);
                pending.push(newer);
            }
            Err(e) => return Err(e),
        }
    }
    // After the windows, so a page whose metrics write failed a moment ago is
    // repaired by the same sync rather than by the next one. Nothing was
    // written for an abandoned window, so there is nothing new to repair.
    if stored {
        repair_missing_activity_metrics(install).await;
        // Here rather than at the settle, because the head window is the whole
        // point of running first: its rows are in SQLite and nothing else in
        // the job will write an activity for as long as the rest of the
        // library, the curves and the owed interval bodies take. Announced once per step
        // rather than once per window, since every reader on the `activities`
        // channel re-reads its whole range on one.
        observer::notify(Announcement::ActivitiesStored);
    }
    Ok(())
}

/// How many of the newest activities the first request asks for, by count.
///
/// Five, because that is what fills the feed's first screen, and because the
/// point is a round trip the athlete does not wait out rather than a slice of
/// the library. Everything else about the sync is unchanged behind it: the
/// window that spans these five runs next and upserts the same rows.
///
/// A count is possible at all because the endpoint takes `limit` beside the
/// date range and answers newest first, measured against the real API on
/// 2026-09-20. The head window below is counted in owed days because that is
/// what the census answers in, which was taken at the time to rule a count
/// out entirely.
pub(super) const FIRST_USE_ACTIVITIES: u32 = 5;

pub(super) fn first_use_window(windows: &[ActivityWindow]) -> Option<ActivityWindow> {
    let head = windows.first()?;
    let owed: Vec<_> = windows
        .iter()
        .filter(|window| window.eligible_ids.is_none())
        .collect();
    if owed.is_empty() {
        // A refetch keeps its eligible ids so the count cannot add unknown rows.
        return (head.range.0 != head.range.1).then(|| ActivityWindow {
            range: head.range.clone(),
            eligible_ids: head.eligible_ids.clone(),
        });
    }
    if owed.len() == 1 && owed[0].range.0 == owed[0].range.1 {
        return None;
    }
    let oldest = owed.iter().map(|window| window.range.0.as_str()).min()?;
    let newest = owed.iter().map(|window| window.range.1.as_str()).max()?;
    Some(ActivityWindow {
        range: (oldest.to_string(), newest.to_string()),
        eligible_ids: None,
    })
}

/// The newest few activities across the planned owed span, ahead of its windows.
///
/// A single owed day uses its ordinary window. A span or several windows uses
/// one count-limited request so rest days do not exclude newer activities.
pub(super) async fn sync_newest_activities(
    install: u64,
    source: &impl Source,
    windows: &[ActivityWindow],
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    // Readiness is owed by the bodies the newest rows still lack, not by the
    // summary windows: a failed body leaves the census advanced, so the next
    // sync owes no window at all and would otherwise never ask again.
    let Some(window) = first_use_window(windows) else {
        return ready_newest_activities(install, source, cancelled).await;
    };
    let outcome = sync_planned_activity_window(
        install,
        source,
        &window,
        Some(FIRST_USE_ACTIVITIES),
        SYNC_REQUEST,
        cancelled,
    )
    .await?;
    if outcome == WindowOutcome::Stored {
        // The whole point of the step: the rows are in SQLite and the feed can
        // paint. Everything behind this is minutes on a fresh library.
        repair_missing_activity_metrics(install).await;
        observer::notify(Announcement::ActivitiesStored);
    }
    ready_newest_activities(install, source, cancelled).await
}

/// The series the detail screen reads. The engine owns the list: the front end
/// asks for it over the bridge and builds nothing of its own, so the body the
/// first-use pass stores is the one the screen finds.
pub(crate) const DETAIL_STREAM_TYPES: &[&str] = &[
    "latlng",
    "altitude",
    "fixed_altitude",
    "heartrate",
    "watts",
    "cadence",
    "distance",
    "time",
    "velocity_smooth",
    "grade_smooth",
    "temp",
    "weather_temp",
    "feels_like",
    "wind_speed",
    "wind_gust",
    "wind_deg",
    "w_bal",
    "ga_velocity",
];

/// `DETAIL_STREAM_TYPES` as the key its stored body sits under: sorted and
/// comma-joined, so two orderings of one selection share a body.
pub(crate) fn detail_stream_types_key() -> &'static str {
    static KEY: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        let mut types = DETAIL_STREAM_TYPES.to_vec();
        types.sort_unstable();
        types.join(",")
    });
    &KEY
}
