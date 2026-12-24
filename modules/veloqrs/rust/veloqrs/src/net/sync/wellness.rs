use super::*;

/// A run of days intervals.icu answered wellness for, both ends included,
/// whether or not it had a row for each of them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct AnsweredDays {
    pub(super) from: chrono::NaiveDate,
    pub(super) through: chrono::NaiveDate,
}

impl AnsweredDays {
    pub(super) fn contains(&self, day: chrono::NaiveDate) -> bool {
        self.from <= day && day <= self.through
    }

    pub(super) fn encode(&self, athlete_id: &str) -> String {
        format!("{athlete_id}|{}|{}", self.from, self.through)
    }

    /// The run a stored value names, when it was answered for `athlete_id`.
    pub(super) fn decode(value: &str, athlete_id: &str) -> Option<Self> {
        Self::decode_any(value)
            .filter(|(owner, _)| *owner == athlete_id)
            .map(|(_, run)| run)
    }

    /// The owner and run a stored value names.
    pub(super) fn decode_any(value: &str) -> Option<(&str, Self)> {
        let mut parts = value.split('|');
        let (owner, from, through) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() {
            return None;
        }
        let day = |text: &str| chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").ok();
        let answered = Self {
            from: day(from)?,
            through: day(through)?,
        };
        (answered.from <= answered.through).then_some((owner, answered))
    }
}

/// Whether the stored answered run covers every day of the window, for the
/// account `owner` names. A run answered for another account says nothing
/// about the connected one, the way the sync's own read (`answered_wellness`)
/// ignores it. An `owner` that is empty, because the library names no account,
/// takes a run whoever it was answered for.
pub(crate) fn answered_wellness_covers(
    value: &str,
    owner: &str,
    oldest: &str,
    newest: &str,
) -> bool {
    let day = |text: &str| chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").ok();
    match (AnsweredDays::decode_any(value), day(oldest), day(newest)) {
        (Some((answered_for, run)), Some(oldest), Some(newest)) => {
            (owner.is_empty() || answered_for == owner)
                && run.contains(oldest)
                && run.contains(newest)
        }
        _ => false,
    }
}

/// The wellness run intervals.icu last answered for this athlete. `None` when
/// none is stored or the read fails, which asks by the stored rows alone.
pub(super) fn answered_wellness(athlete_id: &str) -> Option<AnsweredDays> {
    with_reader(|conn| {
        crate::persistence::settings::setting_from(conn, WELLNESS_ANSWERED_KEY)
            .map_err(|e| log::warn!("[Sync] answered wellness read failed: {e}"))
            .ok()
            .flatten()
    })
    .ok()
    .flatten()
    .and_then(|value| AnsweredDays::decode(&value, athlete_id))
}

/// The answered run once a request from `asked` through `today` succeeds.
///
/// It reaches back to the run held before when nothing lies between the two
/// but stored rows, so a request that starts at the first unheld day extends
/// the run rather than replacing it. Otherwise it is the request alone.
pub(super) fn answered_after(
    stored: &BTreeSet<chrono::NaiveDate>,
    held: Option<AnsweredDays>,
    asked: chrono::NaiveDate,
    today: chrono::NaiveDate,
) -> AnsweredDays {
    let from = match held {
        Some(held)
            if held.from < asked
                && held
                    .through
                    .iter_days()
                    .skip(1)
                    .take_while(|day| *day < asked)
                    .all(|day| stored.contains(&day)) =>
        {
            held.from
        }
        _ => asked,
    };
    AnsweredDays {
        from,
        through: today.max(from),
    }
}

/// The oldest day the default sync asks wellness from.
///
/// The fortnight when every day of the year before it is held, since only
/// recent days move upstream and the upsert merges the fortnight into the
/// year. Otherwise back to the first day the year is missing, so a gap left by
/// a week away is filled by the next run, and an empty store asks the whole
/// year. A day is held when a row is stored for it or when it lies in the run
/// intervals.icu last `answered`: upstream keeps no row for a day it has no
/// data for, so a young account's oldest days never get one. A wipe takes both
/// the rows and the run, so it asks again on its own.
///
/// `owed_from` is the oldest day the census owes an activity download for.
/// That activity moves fitness and form from its day on, so the window reaches
/// back to it, never past the year the screens show.
///
/// `asked` is the run intervals.icu last answered, held or not: the request
/// also reaches back to the fortnight before its last day (`refetch_from`),
/// since upstream still changes those days after it answered. It never reaches
/// past the year either.
pub(super) fn wellness_oldest(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    asked: Option<AnsweredDays>,
    owed_from: Option<&str>,
    today: chrono::NaiveDate,
) -> chrono::NaiveDate {
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let oldest = first_unheld(stored, answered, year, today);
    let oldest = refetch_from(asked).map_or(oldest, |from| oldest.min(from.max(year)));
    let owed = owed_from.and_then(|day| chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok());
    match owed {
        Some(day) if day < oldest => day.max(year),
        _ => oldest,
    }
}

/// The day a request reaches back to because intervals.icu was last asked on
/// the run's last day: the fortnight before it. Only the fortnight before a
/// day is still changing upstream, so the same span counted back from today
/// (`first_unheld` stops there) is the most a request may start at.
pub(super) fn refetch_from(asked: Option<AnsweredDays>) -> Option<chrono::NaiveDate> {
    asked.map(|run| run.through - chrono::Duration::days(WELLNESS_REFRESH_DAYS))
}

/// The first day, from `start`, the fortnight's year does not hold: `start`
/// itself when nothing is held, the fortnight when every day before it is.
pub(super) fn first_unheld(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    start: chrono::NaiveDate,
    today: chrono::NaiveDate,
) -> chrono::NaiveDate {
    let fortnight = today - chrono::Duration::days(WELLNESS_REFRESH_DAYS);
    start
        .iter_days()
        .take_while(|day| *day < fortnight)
        .find(|day| !day_held(stored, answered, *day))
        .unwrap_or(fortnight)
}

pub(super) fn day_held(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    day: chrono::NaiveDate,
) -> bool {
    stored.contains(&day) || answered.is_some_and(|run| run.contains(day))
}

/// The year-long chunk of days older than the held window that is still
/// owed, newest first, as its first and last day. `None` when the library's
/// oldest ride (`floor`) lies inside the year, or every day back to it is held.
///
/// The window is held through the fortnight and back through every day a
/// stored row or the answered run covers; the chunk is the year below the
/// oldest day that run reaches, cut at `floor`.
pub(super) fn wellness_chunk(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    floor: Option<chrono::NaiveDate>,
    today: chrono::NaiveDate,
) -> Option<(chrono::NaiveDate, chrono::NaiveDate)> {
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let floor = floor.filter(|floor| *floor < year)?;
    let fortnight = today - chrono::Duration::days(WELLNESS_REFRESH_DAYS);
    if first_unheld(stored, answered, year, today) < fortnight {
        return None;
    }
    let mut reach = year;
    while reach > floor && day_held(stored, answered, reach - chrono::Duration::days(1)) {
        reach -= chrono::Duration::days(1);
    }
    (reach > floor).then(|| {
        (
            (reach - chrono::Duration::days(WELLNESS_DAYS)).max(floor),
            reach - chrono::Duration::days(1),
        )
    })
}

/// The days to ask wellness for and the run that request answers: its first
/// day, its last day and the run.
///
/// Normally the last day is today. When the stored year is whole and the
/// library's rides (`floor`) reach further back, it is the year-long chunk
/// below the held days, so one response stays the size the year's is.
///
/// A forced sync ignores the recorded run: upstream can fill a day after it
/// answered empty for it, and the run would otherwise hold that day as asked
/// for ever. The request then starts at the first day, back to `floor`, that
/// no stored row covers, and the run it records replaces the old one.
///
/// A forced sync still reads the run's last day before it sets the run aside,
/// so the fortnight before that day is refetched (`wellness_oldest`).
pub(super) fn wellness_request(
    stored: &BTreeSet<chrono::NaiveDate>,
    answered: Option<AnsweredDays>,
    owed_from: Option<&str>,
    floor: Option<chrono::NaiveDate>,
    today: chrono::NaiveDate,
    force: bool,
) -> (chrono::NaiveDate, chrono::NaiveDate, AnsweredDays) {
    let asked = answered;
    let answered = answered.filter(|_| !force);
    if !force && let Some((from, through)) = wellness_chunk(stored, answered, floor, today) {
        return (from, through, answered_after(stored, answered, from, today));
    }
    let oldest = match floor.filter(|_| force) {
        Some(floor) if floor < today - chrono::Duration::days(WELLNESS_DAYS) => {
            let held = first_unheld(stored, None, floor, today);
            let held = refetch_from(asked).map_or(held, |from| held.min(from).max(floor));
            let owed = wellness_oldest(stored, None, asked, owed_from, today);
            held.min(owed)
        }
        _ => wellness_oldest(stored, answered, asked, owed_from, today),
    };
    (
        oldest,
        today,
        answered_after(stored, answered, oldest, today),
    )
}

/// Ask wellness until the days the library's rides reach are held: the chunks
/// below the stored year, newest first, then the request the default sync
/// makes. Each answered chunk is recorded before the next is asked, so a
/// cancelled or failed run keeps what it stored and the next one resumes.
pub(super) async fn sync_wellness_to_floor(
    install: u64,
    source: &impl Source,
    athlete_id: &str,
    owed_from: Option<&str>,
    floor: Option<chrono::NaiveDate>,
    force: bool,
    cancelled: &impl Fn() -> bool,
) -> Result<(), NetError> {
    let today = chrono::Local::now().date_naive();
    for _ in 0..WELLNESS_CHUNKS_MAX {
        let stored = stored_wellness_dates(today, floor);
        let answered = answered_wellness(athlete_id);
        let (oldest, newest, answering) =
            wellness_request(&stored, answered, owed_from, floor, today, force);
        sync_wellness_through(install, source, oldest, newest, Some(answering)).await?;
        if newest >= today || cancelled() {
            break;
        }
    }
    Ok(())
}

/// The most chunks one sync asks, so a run that records nothing cannot loop.
pub(super) const WELLNESS_CHUNKS_MAX: usize = 60;

/// The day of the oldest ride the library stores, the floor wellness is held
/// back to. `None` with no rides or when the read fails.
pub(super) fn oldest_stored_ride_day() -> Option<chrono::NaiveDate> {
    with_reader(|conn| {
        crate::persistence::activities::pooled::oldest_ride_day(conn)
            .map_err(|e| log::warn!("[Sync] oldest ride read failed: {e}"))
            .ok()
            .flatten()
    })
    .ok()
    .flatten()
    .and_then(|day| chrono::NaiveDate::parse_from_str(&day, "%Y-%m-%d").ok())
}

/// The days of the window the device holds wellness for, from the older of
/// the trailing year and `floor`, read off the write lock. Empty when the read
/// fails, which asks the whole year again rather than trusting rows nothing
/// could see.
pub(super) fn stored_wellness_dates(
    today: chrono::NaiveDate,
    floor: Option<chrono::NaiveDate>,
) -> BTreeSet<chrono::NaiveDate> {
    let year = today - chrono::Duration::days(WELLNESS_DAYS);
    let oldest = floor.map_or(year, |floor| floor.min(year)).to_string();
    let newest = today.to_string();
    let dates = with_reader(|conn| {
        crate::persistence::wellness::pooled::dates_between(conn, &oldest, &newest)
            .map_err(|e| log::warn!("[Sync] stored wellness read failed: {e}"))
            .ok()
    })
    .ok()
    .flatten()
    .unwrap_or_default();
    dates
        .iter()
        .filter_map(|day| chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok())
        .collect()
}

/// Persist wellness from `oldest` through today, typed columns plus the
/// untyped body per day, then record `answered` as the run upstream answered.
pub(super) async fn sync_wellness(
    install: u64,
    source: &impl Source,
    oldest: chrono::NaiveDate,
    answered: Option<AnsweredDays>,
) -> Result<(), NetError> {
    let newest = chrono::Local::now().date_naive();
    sync_wellness_through(install, source, oldest, newest, answered).await
}

/// Persist wellness for `oldest` through `newest`, then record `answered`.
pub(super) async fn sync_wellness_through(
    install: u64,
    source: &impl Source,
    oldest: chrono::NaiveDate,
    newest: chrono::NaiveDate,
    answered: Option<AnsweredDays>,
) -> Result<(), NetError> {
    let answered = answered.map(|run| run.encode(source.account()));
    sync_wellness_window(install, source, oldest, newest, SYNC_REQUEST, answered).await
}

/// The targeted wellness pull: the trailing `days` on the interactive lane,
/// without the rest of the profile slice. For a caller that wants current form
/// and fitness and is waiting on the answer.
pub(crate) async fn refresh_wellness(
    install: u64,
    source: &impl Source,
    days: i64,
) -> Result<(), NetError> {
    let oldest = chrono::Local::now().date_naive() - chrono::Duration::days(days);
    let newest = chrono::Local::now().date_naive();
    sync_wellness_window(install, source, oldest, newest, PROFILE_SLICE, None).await
}

/// Persist wellness from `oldest` through today, typed columns plus the
/// untyped body per day.
///
/// `answered`, when given, is written as `WELLNESS_ANSWERED_KEY` only after
/// the rows are stored, so a failed fetch or write leaves the days owed. An
/// empty answer is still an answer: upstream has nothing for those days.
pub(super) async fn sync_wellness_window(
    install: u64,
    source: &impl Source,
    oldest: chrono::NaiveDate,
    newest: chrono::NaiveDate,
    dispatch: Dispatch,
    answered: Option<String>,
) -> Result<(), NetError> {
    let days = source
        .wellness(&oldest.to_string(), &newest.to_string(), dispatch)
        .await?;
    if days.is_empty() {
        if let Some(answered) = answered {
            crate::persistence::with_persistent_engine_blocking_for(install, move |engine| {
                record_answered_wellness(engine, &answered);
            })
            .await
            .ok_or(NetError::EngineClosed)?;
        }
        return Ok(());
    }

    let rows: Vec<crate::persistence::wellness::WellnessRow> = days
        .into_iter()
        .map(|(r, body)| crate::persistence::wellness::WellnessRow {
            date: r.id,
            ctl: r.ctl,
            atl: r.atl,
            ramp_rate: r.ramp_rate,
            hrv: r.hrv,
            resting_hr: r.resting_hr,
            weight: r.weight,
            sleep_secs: r.sleep_secs.map(|s| crate::WholeNumber(s as i64)),
            sleep_score: r.sleep_score,
            soreness: r.soreness,
            fatigue: r.fatigue,
            stress: r.stress,
            mood: r.mood,
            motivation: r.motivation,
            raw: Some(body),
        })
        .collect();

    // Through `store_body` for the announcement: nothing else says wellness
    // landed, so the three screens that read it were woken by the `activities`
    // channel, which fires per synced page while wellness is written once. The
    // activity id is empty because wellness is a day and not an activity; the
    // kind is what a reader filters on.
    store_body_or_fail(install, "wellness", String::new(), move |engine| {
        engine.upsert_wellness(&rows)?;
        if let Some(answered) = answered {
            record_answered_wellness(engine, &answered);
        }
        Ok(())
    })
    .await?;
    Ok(())
}

/// Write the answered run. A failure only costs the next run a wider request,
/// so it is logged rather than failing a step whose rows already landed.
pub(super) fn record_answered_wellness(engine: &PersistentEngine, answered: &str) {
    if let Err(e) = engine.set_setting(WELLNESS_ANSWERED_KEY, answered) {
        log::warn!("[Sync] answered wellness write failed: {e}");
    }
}
