//! The calendar screen's read: the window it may span, the week it starts on,
//! and the days, weeks and plans inside it.

use super::*;

/// The most days one calendar read answers.
pub const CALENDAR_MAX_DAYS: i64 = 400;

/// Why a calendar read answered nothing.
#[derive(Debug)]
pub enum CalendarScreenError {
    /// The ask's window is not one the read answers.
    BadWindow(&'static str),
    Database(rusqlite::Error),
}

impl From<rusqlite::Error> for CalendarScreenError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

impl std::fmt::Display for CalendarScreenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadWindow(reason) => f.write_str(reason),
            Self::Database(error) => error.fmt(f),
        }
    }
}

/// The day a week starts on, 1 for Monday: the cut `weekly_totals` and
/// every other week of the engine are made on.
pub(super) const FIRST_WEEKDAY: u32 = 1;

/// The calendar page's one read: each day of a window with its activities,
/// load and planned events, and each week the window touches with what was
/// done, what was planned and how the week stands against the one before.
///
/// A week is read whole whatever part of it the window covers, so its totals
/// are the ones `insights_data` reads for that week. The week still running
/// is judged against the same part of the week before, as the weekly card
/// judges it. The weeks grain leaves each day's activities out and keeps its planned
/// events without their steps, step bar and description.
pub fn calendar_screen_data(
    conn: &Connection,
    ask: &crate::FfiCalendarScreenAsk,
) -> Result<crate::FfiCalendarScreen, CalendarScreenError> {
    use chrono::{Datelike, Duration, NaiveDate};
    use std::collections::HashMap;

    pub(super) const DAY: i64 = 86_400;
    let parse = |text: &str| {
        NaiveDate::parse_from_str(text, "%Y-%m-%d")
            .map_err(|_| CalendarScreenError::BadWindow("a window edge is not a day"))
    };
    let (oldest, newest) = (parse(&ask.oldest)?, parse(&ask.newest)?);
    if newest < oldest {
        return Err(CalendarScreenError::BadWindow(
            "the window ends before it starts",
        ));
    }
    if (newest - oldest).num_days() + 1 > CALENDAR_MAX_DAYS {
        return Err(CalendarScreenError::BadWindow(
            "the window is longer than 400 days",
        ));
    }
    if !ask.now_wall_seconds.is_finite() {
        return Err(CalendarScreenError::BadWindow("the clock is not a number"));
    }
    let now = crate::ffi_types::int_from_wire(ask.now_wall_seconds);
    let midnight = |date: NaiveDate| date.and_time(chrono::NaiveTime::MIN).and_utc().timestamp();
    let iso = |date: NaiveDate| date.format("%Y-%m-%d").to_string();
    let today = chrono::DateTime::from_timestamp(now, 0).map_or(oldest, |at| at.date_naive());
    let first_week = oldest - Duration::days(i64::from(oldest.weekday().num_days_from_monday()));
    let last_week = newest - Duration::days(i64::from(newest.weekday().num_days_from_monday()));
    let (window_start, window_end) = (midnight(oldest), midnight(newest) + DAY - 1);
    let (span_start, span_end) = (midnight(first_week), midnight(last_week) + 7 * DAY - 1);

    let with_activities = ask.grain == crate::FfiCalendarGrain::Days;
    let loads: HashMap<String, crate::FfiDayLoad> =
        crate::persistence::fitness::derivations::pooled::daily_activity_loads(
            conn,
            window_start,
            window_end,
        )
        .into_iter()
        .map(|load| (load.date.clone(), load))
        .collect();
    let events = crate::persistence::calendar::pooled::planned_events(conn, span_start, span_end)?;
    let paired: HashMap<&str, f64> = events
        .iter()
        .filter_map(|event| Some((event.paired_activity_id.as_deref()?, event.id?)))
        .collect();
    let load_source = crate::persistence::week_plan::load_source_name();
    let mut activities: HashMap<String, Vec<crate::FfiCalendarActivity>> = HashMap::new();
    if with_activities {
        let mut stmt = conn.prepare(
            "SELECT m.activity_id, m.name, m.sport_type, m.date, m.moving_time, m.distance,
                    m.training_load,
                    EXISTS (SELECT 1 FROM gps_tracks g WHERE g.activity_id = m.activity_id)
             FROM activity_metrics m WHERE m.date BETWEEN ?1 AND ?2
             ORDER BY m.date, m.activity_id",
        )?;
        let rows = stmt.query_map(rusqlite::params![window_start, window_end], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, f64>(4)?,
                row.get::<_, f64>(5)?,
                row.get::<_, Option<f64>>(6)?,
                row.get::<_, bool>(7)?,
            ))
        })?;
        for row in rows {
            let (id, name, sport_type, date, moving_time, distance, training_load, has_track) =
                row?;
            let Some(start) = chrono::DateTime::from_timestamp(date, 0) else {
                continue;
            };
            activities
                .entry(start.format("%Y-%m-%d").to_string())
                .or_default()
                .push(crate::FfiCalendarActivity {
                    planned_event_id: paired.get(id.as_str()).copied(),
                    beside: events
                        .iter()
                        .find(|event| event.paired_activity_id.as_deref() == Some(id.as_str()))
                        .map(|event| {
                            crate::persistence::week_plan::beside_from(
                                conn,
                                &crate::persistence::week_plan::PlannedFigures {
                                    sport: &event.sport,
                                    seconds: event.moving_time,
                                    metres: event.distance,
                                    load: event.training_load,
                                    line: event.line.as_ref(),
                                },
                                &[(id.clone(), moving_time, distance, training_load)],
                                load_source.as_deref(),
                            )
                        })
                        .transpose()
                        .map_err(|_| rusqlite::Error::InvalidQuery)?,
                    family: crate::sport::sport_family_key(&sport_type),
                    start_date_local: start.format("%Y-%m-%dT%H:%M:%S").to_string(),
                    id,
                    name,
                    sport_type,
                    moving_time,
                    distance,
                    training_load,
                    has_track,
                });
        }
    }

    let mut days = Vec::new();
    let mut date = oldest;
    while date <= newest {
        let key = iso(date);
        days.push(crate::FfiCalendarDay {
            load: loads
                .get(&key)
                .cloned()
                .unwrap_or_else(|| crate::persistence::fitness::derivations::day_load(&key, &[])),
            activities: activities.remove(&key).unwrap_or_default(),
            events: events
                .iter()
                // On each day it covers, its first marked by `day`. A week's own
                // entry is on its week and on no day.
                .filter(|e| !e.for_week && e.day <= key && key <= e.last_day)
                .cloned()
                .map(|event| {
                    if with_activities {
                        event
                    } else {
                        // The athlete's own steps would otherwise travel inside the line.
                        let line = event.line.map(|line| {
                            crate::persistence::week_plan::WeekPlanLine {
                                lines: Vec::new(),
                                bar: Vec::new(),
                                ..line
                            }
                        });
                        crate::persistence::calendar::FfiPlannedEvent {
                            lines: Vec::new(),
                            bar: Vec::new(),
                            description: None,
                            line,
                            ..event
                        }
                    }
                })
                .collect(),
            date: key,
        });
        date += Duration::days(1);
    }

    let mut undated: HashMap<String, Vec<crate::persistence::week_plan::WeekPlanLine>> =
        HashMap::new();
    for line in
        crate::persistence::week_plan::undated_between(conn, &iso(first_week), &iso(last_week))?
    {
        undated.entry(line.week.clone()).or_default().push(line);
    }
    let week_count = u32::try_from((last_week - first_week).num_days() / 7 + 1).unwrap_or(1);
    let mut plan_heads: HashMap<String, crate::persistence::week_plan::PlanWeekHead> =
        crate::persistence::week_plan::build_weeks(conn, first_week, week_count, today)?
            .into_iter()
            .map(|week| (week.week, week.head))
            .collect();
    let mut weeks = Vec::new();
    let mut monday = first_week;
    while monday <= last_week {
        let sunday = monday + Duration::days(6);
        let (start, end) = (midnight(monday), midnight(sunday) + DAY - 1);
        let partial = now < end;
        // A running week is read to now and the week before to the same
        // point. A week that has not begun reads as an empty window against
        // an empty one, and so is compared with nothing.
        let through = if partial { now.max(start - 1) } else { end };
        let previous_through = through - 7 * DAY;
        let comparison = super::super::summary_comparison(
            conn,
            (start, through, start - 7 * DAY, previous_through),
        )?;
        // The Plan screen's head for the week: every session and race with a
        // time, whoever wrote it, each once in the week it starts. Load is the
        // source's alone, since only a source gives one.
        let head = plan_heads.remove(&iso(monday));
        let planned_duration = head.as_ref().map_or(0.0, |head| head.planned_seconds);
        let planned_load = head
            .as_ref()
            .and_then(|head| head.planned_load.as_ref())
            .map_or(0.0, |load| load.load);
        weeks.push(crate::FfiCalendarWeek {
            undated: undated.remove(&iso(monday)).unwrap_or_default(),
            start: iso(monday),
            end: iso(sunday),
            partial,
            planned_duration,
            planned_load,
            comparison,
        });
        monday += Duration::days(7);
    }

    let planned_window = crate::persistence::calendar::pooled::stored_span(conn)?
        .map(|(oldest, newest)| crate::FfiCalendarCoverage { oldest, newest });
    let plan_source = crate::persistence::library::sources::is_enabled(
        conn,
        crate::persistence::library_sources::FfiSourceKind::Intervals,
    )?;
    Ok(crate::FfiCalendarScreen {
        today: iso(today),
        first_weekday: FIRST_WEEKDAY,
        planned_window,
        plan_source,
        days,
        weeks,
    })
}
