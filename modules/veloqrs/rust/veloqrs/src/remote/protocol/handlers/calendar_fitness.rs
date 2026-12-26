use super::*;

pub(in crate::remote::protocol) fn calendar_screen(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::persistence::screens::pooled::CalendarScreenError;
    let ask: crate::FfiCalendarScreenAsk = params(ask)?;
    match crate::persistence::screens::pooled::calendar_screen_data(conn, &ask) {
        Ok(screen) => to_result(&screen),
        Err(CalendarScreenError::BadWindow(reason)) => Err(bad(reason)),
        Err(CalendarScreenError::Database(error)) => Err(error.to_string()),
    }
}

/// One write to the athlete's own week plan, the one the phone makes through
/// `week_plan::apply`, answered as the lines before and after.
pub(super) fn week_plan_write(
    engine: &crate::persistence::PersistentEngine,
    command: crate::persistence::week_plan::WeekPlanCommand,
    target: Option<&str>,
    summary: String,
) -> Result<Written, String> {
    let now = crate::clock::Clock::now().now_seconds;
    let change = crate::persistence::week_plan::apply(&engine.db, command, now)
        .map_err(|refusal| refusal.to_string())?;
    crate::net::sync::plan_exchange::after_change(crate::persistence::engine_install());
    let target_id = target
        .map(str::to_owned)
        .or_else(|| change.after.first().map(|line| line.id.clone()))
        .unwrap_or_default();
    Ok(Written {
        result: to_result(&change)?,
        moved: "calendar",
        target_id,
        summary,
        starts_backfill: false,
        ranks: false,
        undo: Undo::not_kept(),
    })
}

pub(in crate::remote::protocol) fn calendar_week_add(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWeekAddAsk = params(ask)?;
    let week = ask.draft.week.clone();
    week_plan_write(
        engine,
        crate::persistence::week_plan::WeekPlanCommand::Add { draft: ask.draft },
        None,
        format!("Added a line to the week of {week}"),
    )
}

pub(in crate::remote::protocol) fn calendar_week_edit(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWeekEditAsk = params(ask)?;
    let id = ask.id.clone();
    week_plan_write(
        engine,
        crate::persistence::week_plan::WeekPlanCommand::Edit {
            id: ask.id,
            draft: ask.draft,
            clear: ask.clear,
        },
        Some(&id),
        "Changed a week plan line".into(),
    )
}

pub(in crate::remote::protocol) fn calendar_week_move(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWeekMoveAsk = params(ask)?;
    let id = ask.id.clone();
    let summary = format!(
        "Moved a week plan line by {} days{}",
        ask.days,
        if ask.with_later {
            " with the later ones"
        } else {
            ""
        }
    );
    week_plan_write(
        engine,
        crate::persistence::week_plan::WeekPlanCommand::Move {
            id: ask.id,
            days: ask.days,
            with_later: ask.with_later,
        },
        Some(&id),
        summary,
    )
}

pub(in crate::remote::protocol) fn calendar_week_remove(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWeekRemoveAsk = params(ask)?;
    let id = ask.id.clone();
    week_plan_write(
        engine,
        crate::persistence::week_plan::WeekPlanCommand::Remove { id: ask.id },
        Some(&id),
        "Removed a week plan line".into(),
    )
}

pub(in crate::remote::protocol) fn calendar_week_fill_accept(
    engine: &mut crate::persistence::PersistentEngine,
    ask: Value,
) -> Result<Written, String> {
    let ask: FfiLinkWeekFillAcceptAsk = params(ask)?;
    let week = ask.week.clone();
    week_plan_write(
        engine,
        crate::persistence::week_plan::WeekPlanCommand::Fill {
            week: ask.week,
            drafts: ask.drafts,
        },
        None,
        format!("Filled the week of {week}"),
    )
}

pub(in crate::remote::protocol) fn calendar_week_fill_preview(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkWeekFillPreviewAsk = params(ask)?;
    to_result(&crate::persistence::week_plan::fill_preview(
        conn,
        &ask.week,
        &ask.from_week,
        ask.source,
    )?)
}

pub(in crate::remote::protocol) fn insights_workout_sections(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkWorkoutSectionsAsk = params(ask)?;
    let sections =
        crate::objects::sections::workout_sections_read(conn, &ask.sport_type, ask.limit);
    to_result(&FfiLinkWorkoutSections { sections })
}

pub(in crate::remote::protocol) fn bad(reason: &str) -> String {
    format!("bad params: {reason}")
}

/// The whole-second window the phone's own reads take, refused when it ends
/// before it starts or is not a number.
pub(in crate::remote::protocol) fn seconds_window(
    start: f64,
    end: f64,
) -> Result<(i64, i64), String> {
    if !start.is_finite() || !end.is_finite() {
        return Err(bad("a window edge is not a number"));
    }
    if end < start {
        return Err(bad("the window ends before it starts"));
    }
    Ok((
        crate::ffi_types::int_from_wire(start),
        crate::ffi_types::int_from_wire(end),
    ))
}

/// A window in days, 0 for all time.
pub(in crate::remote::protocol) fn day_window(days: f64) -> Result<i64, String> {
    if !days.is_finite() || days < 0.0 {
        return Err(bad("days is negative or not a number"));
    }
    Ok(crate::ffi_types::int_from_wire(days))
}

pub(in crate::remote::protocol) fn iso_day(day: &str) -> Result<chrono::NaiveDate, String> {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .map_err(|_| bad(&format!("{day:?} is not a YYYY-MM-DD day")))
}

pub(in crate::remote::protocol) fn fitness_screen(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkFitnessScreenAsk = params(ask)?;
    let screen = crate::persistence::screens::pooled::fitness_screen_data(
        conn,
        &crate::persistence::wellness::today_iso(),
        &ask.span_days,
        &ask.windows,
    )
    .map_err(|error| error.to_string())?;
    to_result(&screen)
}

pub(in crate::remote::protocol) fn fitness_wellness(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkWellnessAsk = params(ask)?;
    if iso_day(&ask.newest)? < iso_day(&ask.oldest)? {
        return Err(bad("the window ends before it starts"));
    }
    let days =
        crate::persistence::wellness::pooled::days_with_coverage(conn, &ask.oldest, &ask.newest)
            .map_err(|error| error.to_string())?;
    to_result(&days)
}

pub(in crate::remote::protocol) fn fitness_loads(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkLoadsAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let days =
        crate::persistence::fitness::derivations::pooled::daily_activity_loads(conn, start, end);
    to_result(&FfiLinkDayLoads::of(days))
}

/// The window a totals ask names: an inclusive span of seconds, or with no
/// start, all time up to its end.
pub(super) fn totals_window(start: Option<f64>, end: f64) -> Result<(Option<i64>, i64), String> {
    match start {
        Some(start) => {
            let (start, end) = seconds_window(start, end)?;
            Ok((Some(start), end))
        }
        None if end.is_finite() => Ok((None, crate::ffi_types::int_from_wire(end))),
        None => Err(bad("a window edge is not a number")),
    }
}

pub(in crate::remote::protocol) fn fitness_totals(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkTotalsAsk = params(ask)?;
    let (start, end) = totals_window(ask.start_ts, ask.end_ts)?;
    let today =
        chrono::NaiveDate::parse_from_str(&crate::persistence::wellness::today_iso(), "%Y-%m-%d")
            .map_err(|error| error.to_string())?;
    let totals = crate::persistence::fitness::derivations::pooled::totals_series(
        conn,
        start,
        end,
        ask.bucket,
        &ask.sport_families,
        today,
    )
    .map_err(|reason| bad(&reason))?;
    to_result(&totals)
}

pub(in crate::remote::protocol) fn fitness_activities(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkActivitiesAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let columns = crate::persistence::fitness::activity_columns::activity_columns(
        conn,
        start,
        end,
        &ask.sport_families,
        ask.pair,
    )
    .map_err(|error| error.to_string())?;
    to_result(&columns)
}

pub(in crate::remote::protocol) fn fitness_zones(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkZonesAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let zones = crate::persistence::fitness::derivations::pooled::zone_distribution_named(
        conn,
        &ask.sport_type,
        &ask.zone_type,
        start,
        end,
    );
    to_result(&zones)
}

pub(in crate::remote::protocol) fn fitness_zone_series(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkZoneSeriesAsk = params(ask)?;
    let (start, end) = seconds_window(ask.start_ts, ask.end_ts)?;
    let bucket = crate::persistence::fitness::derivations::pooled::ZoneBucket::parse(&ask.bucket)
        .ok_or_else(|| bad("bucket is week or month"))?;
    let series = crate::persistence::fitness::derivations::pooled::zone_series(
        conn,
        &ask.sport_type,
        &ask.zone_type,
        start,
        end,
        bucket,
    )?;
    to_result(&series)
}

/// The wall-clock second a curve window ends at, when the ask names one.
pub(in crate::remote::protocol) fn window_end(end_ts: Option<f64>) -> Result<Option<i64>, String> {
    match end_ts {
        None => Ok(None),
        Some(end) if end.is_finite() => Ok(Some(crate::ffi_types::int_from_wire(end))),
        Some(_) => Err(bad("endTs is not a number")),
    }
}

pub(in crate::remote::protocol) fn fitness_power_curve(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkPowerCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let (_, curve) = crate::persistence::curves::pooled::power_curve_ending(
        conn,
        &ask.sport,
        days,
        end,
        crate::clock::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPowerCurve { curve })
}

pub(in crate::remote::protocol) fn fitness_pace_curve(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkPaceCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let (_, curve) = crate::persistence::curves::pooled::pace_curve_ending(
        conn,
        &ask.sport,
        days,
        ask.gap,
        end,
        crate::clock::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkPaceCurve { curve })
}

pub(in crate::remote::protocol) fn fitness_hr_curve(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkHeartRateCurveAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let clock = crate::clock::Clock::now();
    let pinned = window_end(ask.end_ts)?;
    let end = pinned.unwrap_or(clock.now_wall_seconds);
    // A window the ask pins is stamped with its own end, so one ask has one
    // answer text; an open window ends now and is stamped now.
    let computed_at = pinned.unwrap_or(clock.now_seconds);
    let curve = crate::persistence::fitness::hr_curve::heart_rate_curve_ending(
        conn,
        &ask.sport,
        days,
        end,
        computed_at,
    )
    .map_err(|error| error.to_string())?;
    to_result(&FfiLinkHeartRateCurve { curve })
}

pub(in crate::remote::protocol) fn fitness_curve_set(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::remote::curve_set::{FfiLinkCurveSetAsk, MAX_WINDOWS, Window, curve_set};
    let ask: FfiLinkCurveSetAsk = params(ask)?;
    if ask.windows.is_empty() || ask.windows.len() > MAX_WINDOWS {
        return Err(bad(&format!("windows takes one to {MAX_WINDOWS}")));
    }
    let windows = ask
        .windows
        .iter()
        .map(|window| {
            Ok(Window {
                days: day_window(window.days)?,
                end: window_end(window.end_ts)?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let set = curve_set(
        conn,
        ask.kind,
        &ask.sport,
        ask.gap,
        &windows,
        crate::clock::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&set)
}

pub(in crate::remote::protocol) fn compare_ids(ids: &[String]) -> Result<(), String> {
    use crate::remote::compare::{MAX_IDS, MIN_IDS};
    if (MIN_IDS..=MAX_IDS).contains(&ids.len()) {
        Ok(())
    } else {
        Err(bad(&format!("ids takes {MIN_IDS} to {MAX_IDS}")))
    }
}

pub(in crate::remote::protocol) fn compare_series(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    use crate::remote::compare::{FfiLinkCompareSeriesAsk, MAX_POINTS};
    let ask: FfiLinkCompareSeriesAsk = params(ask)?;
    compare_ids(&ask.ids)?;
    if ask.types.is_empty() {
        return Err(bad("types takes at least one"));
    }
    if !(1..=MAX_POINTS).contains(&ask.points) {
        return Err(bad(&format!("points takes 1 to {MAX_POINTS}")));
    }
    let series =
        crate::remote::compare::compare_series(conn, &ask).map_err(|error| error.to_string())?;
    to_result(&series)
}

pub(in crate::remote::protocol) fn compare_curves(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: crate::remote::compare::FfiLinkCompareCurvesAsk = params(ask)?;
    compare_ids(&ask.ids)?;
    let curves =
        crate::remote::compare::compare_curves(conn, &ask).map_err(|error| error.to_string())?;
    to_result(&curves)
}

pub(in crate::remote::protocol) fn fitness_best_efforts(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkBestEffortsAsk = params(ask)?;
    let days = day_window(ask.days)?;
    let end = window_end(ask.end_ts)?;
    let data = crate::persistence::screens::pooled::best_efforts_data_ending(
        conn,
        days,
        end,
        crate::clock::Clock::now(),
    )
    .map_err(|error| error.to_string())?;
    to_result(&data)
}

pub(in crate::remote::protocol) fn strength_screen(
    conn: &Connection,
    ask: Value,
) -> Result<Value, String> {
    let ask: FfiLinkStrengthAsk = params(ask)?;
    let end_wall = window_end(ask.end_ts)?;
    let (start, end, weeks) = crate::objects::strength::screen_windows(
        crate::ffi_types::int_from_wire(ask.now_wall_seconds),
        ask.period_days,
        end_wall,
        STRENGTH_WEEKS,
    );
    let screen = crate::objects::strength::strength_screen_from(conn, start, end, weeks)
        .map_err(|error| error.to_string())?;
    let unit = athlete_unit(conn)?;
    to_result(&link_screen(screen, unit))
}

pub(in crate::remote::protocol) fn athlete_unit(conn: &Connection) -> Result<WeightUnit, String> {
    crate::persistence::strength_sessions::athlete_weight_unit_on(conn)
        .map_err(|error| error.to_string())
}
