use super::*;

/// How many page metrics writes have failed this session.
///
/// The page write warns and carries on rather than failing, so before this
/// counter nothing said whether the loss ever happens in the field. The
/// running total rides on the warning, which is the only reader outside the
/// test that proves it moves.
pub(super) static METRICS_WRITES_FAILED: AtomicU64 = AtomicU64::new(0);

/// Record a page whose metrics write failed while its bodies landed.
pub(super) fn metrics_write_failed(e: &rusqlite::Error) {
    let total = METRICS_WRITES_FAILED.fetch_add(1, Ordering::Relaxed) + 1;
    log::warn!("[Sync] activity metrics upsert failed ({total} this session): {e}");
}

/// Fill the metrics rows of activities that hold a body and nothing else, and
/// answer how many were written.
///
/// `sync_activity_window` writes both tables in one closure and warns rather
/// than failing when the metrics half does not land, so an activity can keep
/// its body and lose its row. It is then absent from every aggregate reading
/// `activity_metrics`, which is the whole Health tab, until a later window
/// happens to carry it again. The body is the payload the row was built from,
/// so the repair needs no network.
///
/// Once per activity step, not once per page: the ordinary answer is an empty
/// list, and the TypeScript pass this replaces read every stored id back over
/// the FFI on every `activities` announcement and filtered a whole-library
/// parsed array against it.
pub(super) async fn repair_missing_activity_metrics(install: u64) -> usize {
    let orphans = crate::persistence::with_persistent_engine_blocking(|engine| {
        engine.activity_bodies_without_metrics()
    })
    .await
    .and_then(|r| r.ok())
    .unwrap_or_default();
    if orphans.is_empty() {
        return 0;
    }

    let mut metrics = Vec::with_capacity(orphans.len());
    for (activity_id, date, raw) in orphans {
        // One unreadable payload is not the sweep's problem: failing here
        // would leave every other activity out of the Health tab.
        match crate::net::intervals::metrics_from_body(&raw, date, &activity_id) {
            Ok(row) => metrics.push(row),
            Err(_) => {
                log::warn!("[Sync] metrics repair could not read the body for {activity_id}");
            }
        }
    }
    if metrics.is_empty() {
        return 0;
    }

    let filled = metrics.len();
    let stored = crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
        engine.set_activity_metrics(metrics)
    })
    .await;
    match stored {
        Some(Ok(())) => {
            // No announcement of its own: the repair runs inside the activity
            // step, and `sync_settled` at the end of the job is what wakes the
            // screens that read `activity_metrics`.
            log::info!("[Sync] metrics repair filled {filled} activities");
            filled
        }
        Some(Err(e)) => {
            metrics_write_failed(&e);
            0
        }
        None => 0,
    }
}

/// Midnight for a YYYY-MM-DD day, as epoch seconds.
pub(super) fn day_start_timestamp(day: &str) -> Option<i64> {
    start_date_to_timestamp(Some(&format!("{}T00:00:00", day)))
}

/// The days before today the routine sync reads in full, so a pairing or an
/// edit the source writes after the day reaches the phone.
pub(crate) const CALENDAR_DAYS_BACK: i64 = 14;

/// The days after today the routine sync reads in full, so a block planned
/// weeks ahead is held.
pub(crate) const CALENDAR_DAYS_ON: i64 = 84;

/// The routine sync's calendar window, from [`CALENDAR_DAYS_BACK`] before
/// today to [`CALENDAR_DAYS_ON`] after it.
pub(super) fn calendar_window() -> (String, String) {
    let today = chrono::Local::now().date_naive();
    (
        (today - chrono::Duration::days(CALENDAR_DAYS_BACK)).to_string(),
        (today + chrono::Duration::days(CALENDAR_DAYS_ON)).to_string(),
    )
}

/// The first day the index of all time asks for: before any calendar the
/// source holds.
const CALENDAR_INDEX_FIRST_DAY: &str = "2000-01-01";

/// The days after today the index of all time asks for: past any plan an
/// athlete builds.
const CALENDAR_INDEX_DAYS_ON: i64 = 3653;

/// How long an index of all time stands before the sync reads it again,
/// unless the athlete pulls to refresh or asks to refresh the calendar.
const CALENDAR_INDEX_EVERY_SECS: i64 = 24 * 60 * 60;

/// The window the index of all time asks for.
fn calendar_index_range() -> (String, String) {
    let today = chrono::Local::now().date_naive();
    (
        CALENDAR_INDEX_FIRST_DAY.to_owned(),
        (today + chrono::Duration::days(CALENDAR_INDEX_DAYS_ON)).to_string(),
    )
}

/// Set by an ask to refresh the calendar, so the next sync reads the index
/// of all time whatever its age.
pub(super) static CALENDAR_INDEX_ASKED: AtomicBool = AtomicBool::new(false);

/// The most days, both ends counted, one calendar fetch asks for.
pub(crate) const MAX_CALENDAR_FETCH_DAYS: i64 = 400;

/// A window of local days a calendar fetch may ask for, or the refusal.
pub(crate) fn validate_calendar_window(oldest: &str, newest: &str) -> Result<(), String> {
    let day = |text: &str| {
        chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d")
            .map_err(|_| format!("{text} is not a YYYY-MM-DD day"))
    };
    let (first, last) = (day(oldest)?, day(newest)?);
    if last < first {
        return Err("the newest day is before the oldest".into());
    }
    if (last - first).num_days() + 1 > MAX_CALENDAR_FETCH_DAYS {
        return Err(format!(
            "a window of more than {MAX_CALENDAR_FETCH_DAYS} days is not fetched"
        ));
    }
    Ok(())
}

/// One calendar fetch in progress, which a second ask for the same window
/// waits on instead of fetching again.
pub(crate) struct CalendarFlight {
    pub(super) done: std::sync::Mutex<Option<Result<(), String>>>,
    pub(super) finished: std::sync::Condvar,
}

impl CalendarFlight {
    /// Block until the fetch ends, and answer what it answered.
    pub(crate) fn wait(&self) -> Result<(), String> {
        let mut done = self.done.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(result) = done.clone() {
                return result;
            }
            done = self.finished.wait(done).unwrap_or_else(|e| e.into_inner());
        }
    }
}

pub(crate) struct CalendarFlights;

pub(super) type CalendarFlightMap =
    std::sync::Mutex<std::collections::HashMap<(String, String), std::sync::Arc<CalendarFlight>>>;

pub(super) static CALENDAR_FLIGHTS: std::sync::LazyLock<CalendarFlightMap> =
    std::sync::LazyLock::new(Default::default);

impl CalendarFlights {
    /// The fetch for `key`, and whether this caller is the one to run it.
    pub(crate) fn join(key: &(String, String)) -> (std::sync::Arc<CalendarFlight>, bool) {
        let mut flights = CALENDAR_FLIGHTS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flight) = flights.get(key) {
            return (flight.clone(), false);
        }
        let flight = std::sync::Arc::new(CalendarFlight {
            done: std::sync::Mutex::new(None),
            finished: std::sync::Condvar::new(),
        });
        flights.insert(key.clone(), flight.clone());
        (flight, true)
    }

    /// End the fetch for `key` with `result`, waking every ask that joined it.
    pub(crate) fn finish(
        key: &(String, String),
        flight: &CalendarFlight,
        result: Result<(), String>,
    ) {
        CALENDAR_FLIGHTS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(key);
        *flight.done.lock().unwrap_or_else(|e| e.into_inner()) = Some(result);
        flight.finished.notify_all();
    }
}

/// Fetch and store the calendar events of a window of local days from
/// `source`, replacing what the window held, and answer the window stored.
/// The source is asked before anything is written, so a failure leaves the
/// stored window as it was.
pub(crate) async fn fetch_calendar_window_from(
    install: u64,
    source: &impl Source,
    oldest: &str,
    newest: &str,
) -> Result<(String, String), String> {
    validate_calendar_window(oldest, newest)?;
    fetch_and_store_calendar(install, source, oldest, newest, Lane::Interactive.into())
        .await
        .map_err(|e| e.to_string())?;
    Ok((oldest.to_owned(), newest.to_owned()))
}

/// Fetch a calendar window with the signed-in credential and answer when it
/// is stored. Blocks the calling thread, so it is called from a link worker
/// and never from the JS thread. An ask for a window already being fetched
/// answers with that fetch.
pub(crate) fn fetch_calendar_window(
    oldest: &str,
    newest: &str,
) -> Result<(String, String), String> {
    validate_calendar_window(oldest, newest)?;
    let key = (oldest.to_owned(), newest.to_owned());
    let (flight, leads) = CalendarFlights::join(&key);
    if !leads {
        flight.wait()?;
        return Ok(key);
    }
    let result = match SYNC_SERVICE.build_session() {
        Err(e) => Err(e.message),
        Ok(session) => crate::runtime::block_on(fetch_calendar_window_from(
            crate::persistence::engine_install(),
            &session,
            oldest,
            newest,
        )),
    };
    CalendarFlights::finish(&key, &flight, result.clone().map(|_| ()));
    result
}

/// Fetch and store the calendar events of a window of local days. An event
/// the window held and the answer does not list is marked absent, and the
/// nearest absent events are then asked for by id. A failed list marks
/// nothing.
pub(super) async fn fetch_and_store_calendar(
    install: u64,
    source: &impl Source,
    oldest: &str,
    newest: &str,
    dispatch: Dispatch,
) -> Result<(), NetError> {
    let items = source.calendar(oldest, newest, dispatch).await?;
    let rows: Vec<(String, i64, String)> = items
        .into_iter()
        .filter_map(|(id, start, raw)| {
            start_date_to_timestamp(Some(&start)).map(|ts| (id, ts, raw))
        })
        .collect();
    let (Some(oldest_ts), Some(newest_ts)) = (
        day_start_timestamp(oldest),
        day_start_timestamp(newest).map(|t| t + 86_399),
    ) else {
        return Err(NetError::Decode("invalid calendar window".into()));
    };
    let account = source.account().to_owned();
    let asked: Arc<Mutex<Vec<String>>> = Arc::default();
    let ask_out = asked.clone();
    store_body_or_fail(install, "calendar", String::new(), move |engine| {
        match engine.store_calendar_and_refill(Some(&account), oldest_ts, newest_ts, &rows) {
            Ok(ask) => {
                *ask_out.lock_recover() = ask;
                Ok(())
            }
            // Another account connected while this one's answer was in flight:
            // the answer is dropped, and the new account's own sync fetches.
            Err(e) if crate::persistence::calendar_store::is_other_account(&e) => {
                log::info!("[Sync] calendar answer dropped: {e}");
                Ok(())
            }
            Err(e) => Err(e),
        }
    })
    .await?;
    let ask = std::mem::take(&mut *asked.lock_recover());
    check_absent_events(install, source, ask, dispatch).await
}

/// Ask the source for each absent event by id and store what it answered: not
/// found marks that event gone, found marks it hidden there with the rest of
/// its calendar. Any other answer is asked again on the next pass. A refused
/// credential or a refusal ends the checks, keeping what was answered.
async fn check_absent_events(
    install: u64,
    source: &impl Source,
    ask: Vec<String>,
    dispatch: Dispatch,
) -> Result<(), NetError> {
    use crate::persistence::calendar_store::ById;
    if ask.is_empty() {
        return Ok(());
    }
    let mut answers = Vec::with_capacity(ask.len());
    let mut stopped = None;
    for event_id in ask {
        let answer = match source.calendar_event(&event_id, dispatch).await {
            Ok(Some(body)) => ById::There(body),
            Ok(None) => ById::Gone,
            Err(e) if matches!(e, NetError::Unauthorized) || e.is_refusal() => {
                stopped = Some(e);
                break;
            }
            Err(e) => {
                log::info!("[Sync] calendar check of {event_id} left for the next pass: {e}");
                ById::Unsure
            }
        };
        answers.push((event_id, answer));
    }
    if !answers.is_empty() {
        let account = source.account().to_owned();
        store_body_or_fail(
            install,
            "calendar",
            String::new(),
            move |engine| match engine.store_calendar_checks(Some(&account), &answers) {
                Err(e) if crate::persistence::calendar_store::is_other_account(&e) => {
                    log::info!("[Sync] calendar checks dropped: {e}");
                    Ok(())
                }
                stored => stored,
            },
        )
        .await?;
    }
    match stopped {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// The sync's calendar history: once a day, on a pull to refresh, or after an
/// ask to refresh the calendar, read the index of all time, mark what it no
/// longer lists, and read in full each changed span outside the routine
/// window. The index stands, and the coverage spans all of it, only once
/// every span landed. Runs behind the activities, on the history lane, and
/// not in a run a launch started unless the athlete asked.
pub(super) async fn sync_calendar_history(
    install: u64,
    source: &impl Source,
    force: bool,
    at_launch: bool,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    let asked = CALENDAR_INDEX_ASKED.swap(false, Ordering::Relaxed);
    if at_launch && !asked {
        return Ok(());
    }
    let account = source.account().to_owned();
    let now = chrono::Utc::now().timestamp();
    if !force && !asked {
        let held_account = account.clone();
        let indexed =
            crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
                crate::persistence::calendar_store::indexed_at(&engine.db, Some(&held_account))
            })
            .await
            .ok_or(NetError::EngineClosed)?
            .map_err(|e| NetError::storage("calendar index read failed", &e))?;
        if indexed.is_some_and(|at| now - at < CALENDAR_INDEX_EVERY_SECS) {
            return Ok(());
        }
    }
    let result = read_calendar_history(install, source, account, now, cancelled).await;
    // An ask that did not land is still owed.
    if asked && result.is_err() {
        CALENDAR_INDEX_ASKED.store(true, Ordering::Relaxed);
    }
    result
}

async fn read_calendar_history(
    install: u64,
    source: &impl Source,
    account: String,
    now: i64,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    use crate::persistence::calendar_store::IndexPlan;
    let (first, last) = calendar_index_range();
    let (routine_first, routine_last) = calendar_window();
    let index = source
        .calendar_index(&first, &last, LIBRARY_HISTORY)
        .await?;
    let planned: Arc<Mutex<Option<(IndexPlan, Vec<String>)>>> = Arc::default();
    let plan_out = planned.clone();
    let range = (first.clone(), last.clone());
    let plan_account = account.clone();
    store_body_or_fail(
        install,
        "calendar",
        String::new(),
        move |engine| match engine.store_calendar_index(
            Some(&plan_account),
            &index,
            (range.0.as_str(), range.1.as_str()),
            (routine_first.as_str(), routine_last.as_str()),
        ) {
            Ok(plan) => {
                *plan_out.lock_recover() = Some(plan);
                Ok(())
            }
            Err(e) if crate::persistence::calendar_store::is_other_account(&e) => {
                log::info!("[Sync] calendar index dropped: {e}");
                Ok(())
            }
            Err(e) => Err(e),
        },
    )
    .await?;
    let Some((plan, ask)) = planned.lock_recover().take() else {
        return Ok(());
    };
    check_absent_events(install, source, ask, LIBRARY_HISTORY).await?;

    let mut last_error: Option<NetError> = None;
    for (oldest, newest) in &plan.spans {
        if cancelled() {
            return Ok(());
        }
        match fetch_and_store_calendar(install, source, oldest, newest, LIBRARY_HISTORY).await {
            Ok(()) => {}
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if e.is_refusal() => return Err(e),
            Err(e) => {
                log::warn!("[Sync] calendar history {oldest} to {newest} failed: {e}");
                last_error = Some(e);
            }
        }
    }
    if let Some(e) = last_error {
        return Err(e);
    }
    let pairs_seen = plan.pairs_seen;
    store_body_or_fail(
        install,
        "calendar",
        String::new(),
        move |engine| match engine.record_calendar_index(
            Some(&account),
            (first.as_str(), last.as_str()),
            pairs_seen,
            now,
        ) {
            Err(e) if crate::persistence::calendar_store::is_other_account(&e) => Ok(()),
            stored => stored,
        },
    )
    .await
}

/// Settings key holding the athlete's first-ever activity date.
pub const OLDEST_ACTIVITY_DATE_KEY: &str = "oldest_activity_date";

/// Settings key holding the per-year activity counts, as a `{"YYYY": n}` JSON
/// object. The history slider gates a large widening on it.
pub const ACTIVITY_YEAR_COUNTS_KEY: &str = "activity_year_counts";

/// The calendar date part of a `YYYY-MM-DDT...` local timestamp.
pub(super) fn local_date_of(stamp: &str) -> Option<chrono::NaiveDate> {
    chrono::NaiveDate::parse_from_str(stamp.get(..10)?, "%Y-%m-%d").ok()
}

/// The local date a stored curve describes up to, and the local dates of the
/// activities its response lists.
///
/// The response's own `end_date_local` is the day the window ends on. A body
/// that carries none falls back to the local date of the fetch.
pub(super) fn stored_curve_frame(
    raw: &str,
    days: i64,
    fetched_at: f64,
) -> (chrono::NaiveDate, Vec<chrono::NaiveDate>) {
    let parsed: serde_json::Value = serde_json::from_str(raw).unwrap_or_default();
    let windows = parsed.get("list").and_then(|list| list.as_array());
    let window = windows.and_then(|windows| {
        windows
            .iter()
            .find(|window| window.get("days").and_then(|d| d.as_i64()) == Some(days))
            .or_else(|| windows.first())
    });
    let end = window
        .and_then(|window| window.get("end_date_local"))
        .and_then(|end| end.as_str())
        .and_then(local_date_of)
        .unwrap_or_else(|| {
            chrono::DateTime::from_timestamp(fetched_at as i64, 0)
                .map(|at| at.with_timezone(&chrono::Local).date_naive())
                .unwrap_or_default()
        });
    let contributors = parsed
        .get("activities")
        .and_then(|activities| activities.as_object())
        .map(|activities| {
            activities
                .values()
                .filter_map(|activity| activity.get("start_date_local")?.as_str())
                .filter_map(local_date_of)
                .collect()
        })
        .unwrap_or_default();
    (end, contributors)
}

/// Whether an activity on one of `dates` is inside the `days`-day window
/// ending `fetched_end` but outside the one ending `today`, or the reverse.
///
/// A window holds the dates from `end - days` to `end`, both inclusive. A
/// day rollover that moves no listed date across an edge changes nothing.
pub(super) fn crossed_window_edge(
    dates: &[chrono::NaiveDate],
    days: i64,
    fetched_end: chrono::NaiveDate,
    today: chrono::NaiveDate,
) -> bool {
    let within = |date: chrono::NaiveDate, end: chrono::NaiveDate| {
        date <= end && date >= end - chrono::Duration::days(days)
    };
    dates
        .iter()
        .any(|&date| within(date, fetched_end) != within(date, today))
}

pub(super) fn curve_requests(engine: &PersistentEngine) -> SqlResult<Vec<(CurveKey, i64)>> {
    curve_requests_on(engine, chrono::Local::now().date_naive())
}

/// The curve windows owed, with `today` as the local date the windows end on.
///
/// The all-time window has no leading edge, so only an arrival or a removal
/// owes it.
pub(super) fn curve_requests_on(
    engine: &PersistentEngine,
    today: chrono::NaiveDate,
) -> SqlResult<Vec<(CurveKey, i64)>> {
    // A removal counts as an arrival: the server's curves drew the activity
    // that left, and the family's newest body cannot say so.
    let mut arrivals = engine.try_latest_arrival_by_sport()?;
    arrivals.extend(engine.try_curve_removals_by_sport()?);
    let days_by_sport = engine.try_activity_days_by_sport()?;
    let mut requests = Vec::new();
    for &key in CURVE_KEYS {
        let family = crate::sport::family_of(key.sport);
        let mut held = arrivals
            .iter()
            .filter(|(sport, _)| family.contains(&sport.as_str()))
            .peekable();
        if held.peek().is_none() {
            continue;
        }
        let latest = held.filter_map(|(_, arrived)| *arrived).max();
        let family_dates: Vec<chrono::NaiveDate> = days_by_sport
            .iter()
            .filter(|(sport, _)| family.contains(&sport.as_str()))
            .filter_map(|&(_, day)| {
                chrono::NaiveDate::from_num_days_from_ce_opt(719_163 + day as i32)
            })
            .collect();
        for &days in CURVE_DAYS {
            let stored = engine.get_stored_curve(key.kind, key.sport, days, key.gap)?;
            // A body written in the fetch's own second was written before it:
            // the page write runs ahead of this sweep in the same job.
            if let Some(curve) = stored {
                let arrived_since = latest.is_some_and(|arrived| curve.fetched_at < arrived as f64);
                if !arrived_since {
                    if days == ALL_TIME_CURVE_DAYS {
                        continue;
                    }
                    let (fetched_end, mut dates) =
                        stored_curve_frame(&curve.raw, days, curve.fetched_at);
                    dates.extend(&family_dates);
                    if !crossed_window_edge(&dates, days, fetched_end, today) {
                        continue;
                    }
                }
            }
            requests.push((key, days));
        }
    }
    Ok(requests)
}

/// Every window of `key` in one request.
pub(super) async fn fetch_curve_windows(
    source: &impl Source,
    key: CurveKey,
) -> Result<String, NetError> {
    let windows = every_curve_window();
    let dispatch = Dispatch::from(Lane::Backfill);
    match key.kind {
        CurveKind::Power => source.power_curves(key.sport, &windows, dispatch).await,
        CurveKind::Pace => {
            source
                .pace_curves(key.sport, &windows, key.gap, dispatch)
                .await
        }
    }
}

/// Fetch the screen-read curves whose sport family had an activity arrive,
/// or leave intervals.icu, since the stored curve was fetched.
///
/// A key owing any window is asked for all of them in one request, and the
/// answer is stored as one body per window. A key whose request fails stores
/// nothing and stays owed in full.
pub(super) async fn sync_curves(
    install: u64,
    source: &impl Source,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<(), NetError> {
    let requests =
        crate::persistence::with_persistent_engine_blocking(|engine| curve_requests(engine))
            .await
            .ok_or(NetError::EngineClosed)?
            .map_err(|e| NetError::storage("curve plan read failed", &e))?;

    let mut keys: Vec<CurveKey> = Vec::new();
    for (key, _) in requests {
        if !keys.contains(&key) {
            keys.push(key);
        }
    }

    let mut last_error: Option<NetError> = None;
    for key in keys {
        if cancelled() {
            return Ok(());
        }
        let windows = fetch_curve_windows(source, key)
            .await
            .and_then(|body| split_curve_windows(&body).map_err(NetError::Decode));
        match windows {
            Ok(windows) => {
                let name = match key.kind {
                    CurveKind::Power => "power_curve",
                    CurveKind::Pace => "pace_curve",
                };
                store_body_or_fail(install, name, String::new(), move |engine| {
                    for (days, body) in &windows {
                        engine.set_curve_body(key.kind, key.sport, *days, key.gap, body)?;
                    }
                    Ok(())
                })
                .await?;
            }
            Err(NetError::Unauthorized) => return Err(NetError::Unauthorized),
            Err(e) if e.is_refusal() => return Err(e),
            Err(e) => last_error = Some(e),
        }
    }

    // The rides' own curves are stored by now, so the library curves are worked
    // out from them: a library restored from a backup holds none of them until
    // this fold, and would otherwise wait for the next day.
    store_body_or_fail(install, "local_curves", String::new(), |engine| {
        crate::persistence::fitness::curves_local::fold_stored_result(&engine.db)
    })
    .await?;

    store_body_or_fail(install, "best_efforts_seen", String::new(), |engine| {
        engine.refresh_best_efforts_seen(crate::clock::Clock::now())
    })
    .await?;

    match last_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}
