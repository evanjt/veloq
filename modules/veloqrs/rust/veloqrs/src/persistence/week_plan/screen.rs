use super::*;

/// An activity as a week entry names it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanActivity")]
pub struct WeekPlanActivity {
    /// The id the library keys the activity by.
    pub id: String,
    pub name: String,
    /// Unit: second.
    pub moving_time: f64,
    /// Unit: metre.
    pub distance: f64,
    pub sport_type: String,
    /// Unit: tss.
    pub training_load: f64,
    /// The local start, `YYYY-MM-DDTHH:MM:SS`.
    pub start_date_local: String,
    /// `Some(true)` when the source paired it with the entry, `None` when the
    /// athlete did or it is on no entry.
    pub source_paired: Option<bool>,
}

/// One planned entry of a week: the source's workout or race, or the athlete's
/// line, with the activity that answered it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanEntry")]
pub struct WeekPlanEntry {
    /// The source's event id as text, or the line's id.
    pub key: String,
    pub owner: crate::persistence::calendar::FfiPlanOwner,
    /// Whether the athlete can change it here: only their own lines.
    pub editable: bool,
    pub sport: String,
    /// What the entry is called: the event's name, or the line's text or saved
    /// workout's name.
    pub name: String,
    /// The athlete's line in full, `None` for a source's event.
    pub line: Option<WeekPlanLine>,
    /// The activities that answered the entry, empty when none did. One held
    /// by no row of the library is left out.
    pub activities: Vec<WeekPlanActivity>,
    /// Unit: second.
    pub planned_moving_time: Option<f64>,
    /// Unit: metre.
    pub planned_distance: Option<f64>,
    /// The source's event id, for a follow. `None` for the athlete's line.
    /// Unit: identifier.
    pub event_id: Option<f64>,
    /// The local start time, `HH:MM`, `None` for an entry on its day alone.
    pub starts_at: Option<String>,
    /// The note as the athlete or coach wrote it.
    pub description: Option<String>,
    /// The step bar, one block per line, empty when the entry has no steps.
    pub bar: Vec<crate::persistence::calendar::FfiStepBlock>,
    /// The load the source planned, `None` when it gave none.
    /// Unit: tss.
    pub training_load: Option<f64>,
    /// Whether the entry is a race rather than a session.
    pub race: bool,
    /// What the athlete changed of a received entry in Veloq only, `None`
    /// when it is drawn as the source holds it.
    pub changed_here: Option<crate::persistence::plan_stand_ins::StandInMark>,
    /// A race's priority, the athlete's or the source's letter. `None` for a
    /// race with no letter and for anything else.
    pub priority: Option<WeekPlanPriority>,
    /// What the entry planned beside what its activities did.
    pub beside: Option<crate::persistence::plan_pairs::BesideDoneWire>,
    /// The name of the received event the athlete said this own entry is the
    /// same session as, `None` when they said none.
    pub same_as: Option<String>,
    /// Where the entry stands with the calendar, `None` while the exchange is
    /// off, for an own entry said to be the same as a received one, and for a
    /// kind this app only shows.
    pub exchange: Option<crate::persistence::plan_links::EntryExchange>,
    /// The route or section the athlete chose for the entry, `None` when they
    /// chose none or the one chosen is no longer held.
    pub place: Option<crate::persistence::plan_places::ChosenPlace>,
}

/// One day of a week, or the lines on no day.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanSlot")]
pub struct WeekPlanSlot {
    /// `None` for the athlete's lines on any day of the week.
    /// Unit: iso_date.
    pub day: Option<String>,
    /// The day's entries in the Plan screen's order: race, session, then the
    /// athlete's other lines.
    pub entries: Vec<WeekPlanEntry>,
    /// The day's activities no entry of the week answers.
    pub other_activities: Vec<WeekPlanActivity>,
}

/// A week as the Plan card draws it: Any day, then Monday to Sunday.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanScreen")]
pub struct WeekPlanScreen {
    /// The Monday of the week.
    /// Unit: iso_date.
    pub week: String,
    pub slots: Vec<WeekPlanSlot>,
    /// The sport the library holds most activities of, `None` for an empty library.
    pub usual_sport: Option<String>,
    /// Whether an intervals.icu source is enabled.
    pub has_intervals: bool,
    /// Whether a Garmin source is enabled.
    pub has_garmin: bool,
    /// Whether the exchange is on, so a new entry is sent to the calendar.
    pub exchange_on: bool,
}

fn local_start(date: i64) -> String {
    chrono::DateTime::from_timestamp(date, 0)
        .map(|at| at.format("%Y-%m-%dT%H:%M:%S").to_string())
        .unwrap_or_default()
}

/// The local start of each held activity of the week, by id.
fn activity_starts(
    conn: &Connection,
    start: i64,
    end: i64,
) -> Result<std::collections::HashMap<String, String>, String> {
    let mut stmt = conn
        .prepare_cached(
            "SELECT activity_id, date FROM activity_metrics WHERE date BETWEEN ?1 AND ?2",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([start, end], |row| {
            Ok((row.get::<_, String>(0)?, local_start(row.get(1)?)))
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// The start of one activity, for one that answered an entry outside the week.
fn activity_start(conn: &Connection, id: &str) -> Result<String, String> {
    conn.query_row(
        "SELECT date FROM activity_metrics WHERE activity_id = ?1",
        [id],
        |row| row.get::<_, i64>(0),
    )
    .optional()
    .map(|date| date.map(local_start).unwrap_or_default())
    .map_err(|e| e.to_string())
}

/// The sets each activity did, one exercise per stored set, which the rows join by exercise.
fn done_exercises(
    conn: &Connection,
    activity: &str,
) -> Result<Vec<crate::persistence::strength::sessions::SessionExercise>, String> {
    use crate::persistence::strength::sessions::{SessionExercise, SessionSet};
    let mut stmt = conn
        .prepare_cached(&format!(
            "SELECT exercise_category, exercise_name, repetitions, weight_kg, duration_secs
             FROM exercise_sets WHERE activity_id = ?1 AND set_type = {}
             ORDER BY set_order",
            crate::fit::STORED_ACTIVE
        ))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([activity], |row| {
            Ok(SessionExercise {
                exercise_category: row.get(0)?,
                exercise_name: row.get(1)?,
                sets: vec![SessionSet {
                    reps: row.get(2)?,
                    weight_kg: row.get(3)?,
                    duration_secs: row.get(4)?,
                    ..SessionSet::default()
                }],
                ..SessionExercise::default()
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// The source a plan's and an activity's load figures are named by: the first that supplies
/// the calendar.
pub(crate) fn load_source_name() -> Option<String> {
    use crate::persistence::library::capabilities::{FfiDataKind, suppliers_of};
    suppliers_of(FfiDataKind::Calendar)
        .next()
        .map(|source| format!("{source:?}").to_lowercase())
}

/// What an entry planned, as the one answer in `plan_pairs` reads it.
pub(crate) struct PlannedFigures<'a> {
    pub sport: &'a str,
    pub seconds: Option<f64>,
    pub metres: Option<f64>,
    pub load: Option<f64>,
    pub line: Option<&'a WeekPlanLine>,
}

/// One activity that answered it: its id, time, distance and load.
pub(crate) type DoneFigures = (String, f64, f64, Option<f64>);

/// An entry's planned and done figures, drawn as rows by the one answer in `plan_pairs`.
/// A strength entry's planned sets come from the entry's own copy of its workout.
pub(crate) fn beside_from(
    conn: &Connection,
    planned: &PlannedFigures<'_>,
    activities: &[DoneFigures],
    load_source: Option<&str>,
) -> Result<crate::persistence::plan_pairs::BesideDoneWire, String> {
    use crate::persistence::plan_pairs::{
        self, BesideDoneWire, DoneActivity, PlannedEntry, SourcedLoad,
    };
    let sourced = |value: f64| {
        load_source.map(|source| SourcedLoad {
            value,
            source: source.to_owned(),
        })
    };
    let workout = match planned.line {
        Some(line) => match (&line.workout, &line.workout_id) {
            (Some(workout), _) => Some(workout.clone()),
            (None, Some(id)) => {
                crate::persistence::plan_workouts::read(conn, id).map_err(|e| e.to_string())?
            }
            (None, None) => None,
        },
        None => None,
    };
    let exercises = workout
        .as_ref()
        .and_then(crate::persistence::plan_workouts::sets_of)
        .map(|(exercises, _)| exercises)
        .unwrap_or_default();
    let entry = PlannedEntry {
        sport: planned.sport.to_owned(),
        seconds: planned.seconds,
        metres: planned.metres,
        load: planned.load.and_then(sourced),
        exercises,
    };
    let mut done = Vec::with_capacity(activities.len());
    for (id, seconds, metres, load) in activities {
        done.push(DoneActivity {
            id: id.clone(),
            moving_secs: (*seconds > 0.0).then_some(*seconds),
            metres: (*metres > 0.0).then_some(*metres),
            load: load.and_then(sourced),
            exercises: done_exercises(conn, id)?,
            steps: crate::persistence::plan_step_logs::rows_of(conn, id),
        });
    }
    Ok(BesideDoneWire::from(&plan_pairs::beside_done(&entry, &done)))
}

pub(super) fn beside_of(
    conn: &Connection,
    entry: &super::plan_read::PlanWeekEntry,
    load_source: Option<&str>,
) -> Result<crate::persistence::plan_pairs::BesideDoneWire, String> {
    let done: Vec<DoneFigures> = entry
        .activities
        .iter()
        .map(|a| (a.id.clone(), a.moving_time, a.distance, a.training_load))
        .collect();
    beside_from(
        conn,
        &PlannedFigures {
            sport: &entry.sport,
            seconds: entry.planned_seconds,
            metres: entry.planned_metres,
            load: entry.planned_load,
            line: entry.line.as_ref(),
        },
        &done,
        load_source,
    )
}

/// One week, any day of it, by day: the source's workouts and races, then the
/// athlete's lines, each with the activities that answered it. Notes, targets
/// and every other category of the source's calendar are not entries.
pub fn week_screen(conn: &Connection, week: &str) -> Result<WeekPlanScreen, String> {
    use super::plan_read::PlanEntryKind;
    use crate::persistence::calendar::FfiPlanOwner;

    let monday = parse_day(&week_of(week)?)?;
    let sunday = monday + Duration::days(6);
    let start = monday.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp();
    let end = sunday
        .and_hms_opt(23, 59, 59)
        .unwrap()
        .and_utc()
        .timestamp();

    // The Plan screen's builder, so the card and the calendar agree on the
    // order within a day and on which activity answered which entry.
    let built = super::plan_read::build_weeks(conn, monday, 1, monday)
        .map_err(|e| e.to_string())?
        .pop()
        .ok_or_else(|| "no week was read".to_owned())?;
    let starts = activity_starts(conn, start, end)?;
    let named = |a: &super::plan_read::PlanWeekActivity| -> Result<WeekPlanActivity, String> {
        let start_date_local = match starts.get(&a.id) {
            Some(at) => at.clone(),
            None => activity_start(conn, &a.id)?,
        };
        Ok(WeekPlanActivity {
            id: a.id.clone(),
            name: a.name.clone(),
            moving_time: a.moving_time,
            distance: a.distance,
            sport_type: a.sport_type.clone(),
            training_load: a.training_load.unwrap_or(0.0),
            start_date_local,
            source_paired: a.source_paired,
        })
    };
    // The day sheet reads a received entry's event id, note and steps, which
    // the builder does not carry. Read only when the week holds one.
    let receives = built.days.iter().any(|day| {
        day.entries
            .iter()
            .any(|entry| entry.owner == FfiPlanOwner::Source)
    });
    let mut received: std::collections::HashMap<
        String,
        crate::persistence::calendar::FfiPlannedEvent,
    > = if receives {
        crate::persistence::calendar::pooled::source_events_answered(conn, start, end)
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|(event, _)| (event.key.clone(), event))
            .collect()
    } else {
        std::collections::HashMap::new()
    };
    let load_source = load_source_name();
    let mut placed = std::collections::HashSet::new();
    let mut slots: Vec<WeekPlanSlot> = Vec::with_capacity(8);
    for day in built.days {
        let mut entries = Vec::new();
        for entry in day.entries {
            let wanted = match entry.owner {
                FfiPlanOwner::Source => {
                    matches!(entry.kind, PlanEntryKind::Session | PlanEntryKind::Race)
                }
                _ => true,
            };
            if !wanted {
                continue;
            }
            if entry.owner == FfiPlanOwner::Athlete {
                placed.insert(entry.key.clone());
            }
            let event = (entry.owner == FfiPlanOwner::Source)
                .then(|| received.remove(&entry.key))
                .flatten();
            let activities = entry
                .activities
                .iter()
                .map(&named)
                .collect::<Result<Vec<_>, _>>()?;
            let beside = match entry.beside.clone() {
                Some(beside) => Some(beside),
                None => Some(beside_of(conn, &entry, load_source.as_deref())?),
            };
            entries.push(WeekPlanEntry {
                beside,
                race: entry.kind == PlanEntryKind::Race,
                priority: entry.priority,
                key: entry.key,
                owner: entry.owner,
                editable: entry.may_change,
                sport: entry.sport,
                name: entry.name,
                line: entry.line,
                activities,
                planned_moving_time: entry.planned_seconds,
                planned_distance: entry.planned_metres,
                event_id: event.as_ref().and_then(|e| e.id),
                starts_at: entry.starts_at,
                description: event.as_ref().and_then(|e| e.description.clone()),
                // The body read knows the words, so its answer of a change made
                // there since is the fuller one.
                changed_here: event
                    .as_ref()
                    .and_then(|e| e.changed_here.clone())
                    .or(entry.changed_here),
                bar: event.map(|e| e.bar).unwrap_or_default(),
                training_load: entry.planned_load,
                same_as: entry.same_as,
                exchange: None,
                place: None,
            });
        }
        slots.push(WeekPlanSlot {
            day: day.day,
            entries,
            other_activities: day
                .other_activities
                .iter()
                .map(&named)
                .collect::<Result<Vec<_>, _>>()?,
        });
    }
    // Notes and targets the builder keeps in the head are still the athlete's
    // lines on the card.
    for line in list_week(conn, week)? {
        if placed.contains(&line.id) {
            continue;
        }
        let name = if line.text.is_empty() {
            line.saved_workout_name.clone().unwrap_or_default()
        } else {
            line.text.clone()
        };
        let slot = line
            .day
            .as_deref()
            .and_then(|day| parse_day(day).ok())
            .map(|day| (day - monday).num_days())
            .filter(|offset| (0..7).contains(offset))
            .map_or(0, |offset| offset as usize + 1);
        slots[slot].entries.push(WeekPlanEntry {
            key: line.id.clone(),
            owner: FfiPlanOwner::Athlete,
            editable: true,
            sport: line.sport.clone(),
            name,
            activities: Vec::new(),
            planned_moving_time: planned_seconds_of(&line),
            planned_distance: line.planned_metres,
            event_id: None,
            starts_at: None,
            description: None,
            bar: Vec::new(),
            training_load: None,
            race: false,
            changed_here: None,
            priority: None,
            beside: None,
            same_as: None,
            exchange: None,
            place: None,
            line: Some(line),
        });
    }
    let exchange_account =
        crate::persistence::plan_links::on_for(conn).map_err(|e| e.to_string())?;
    if let Some(account) = exchange_account.as_deref() {
        let today = chrono::Local::now().date_naive().to_string();
        let lines: Vec<&WeekPlanLine> = slots
            .iter()
            .flat_map(|slot| slot.entries.iter())
            .filter_map(|entry| entry.line.as_ref())
            .collect();
        let mut states =
            crate::persistence::plan_links::entry_states(conn, account, &lines, &today)
                .map_err(|e| e.to_string())?;
        for entry in slots.iter_mut().flat_map(|slot| slot.entries.iter_mut()) {
            if let Some(line) = &entry.line {
                entry.exchange = states.remove(&line.id);
            }
        }
        let events: Vec<String> = slots
            .iter()
            .flat_map(|slot| slot.entries.iter())
            .filter(|entry| entry.owner == FfiPlanOwner::Source)
            .map(|entry| entry.key.clone())
            .collect();
        let events: Vec<&str> = events.iter().map(String::as_str).collect();
        let mut event_states = crate::persistence::plan_links::event_states(conn, account, &events)
            .map_err(|e| e.to_string())?;
        for entry in slots.iter_mut().flat_map(|slot| slot.entries.iter_mut()) {
            if entry.owner == FfiPlanOwner::Source {
                entry.exchange = event_states.remove(&entry.key);
            }
        }
    }
    let keys: Vec<(FfiPlanOwner, String)> = slots
        .iter()
        .flat_map(|slot| slot.entries.iter())
        .map(|entry| (entry.owner, entry.key.clone()))
        .collect();
    let chosen = crate::persistence::plan_places::chosen_for(conn, &keys)?;
    for entry in slots.iter_mut().flat_map(|slot| slot.entries.iter_mut()) {
        let owner = crate::persistence::plan_pairs::owner_word(entry.owner);
        entry.place = chosen.get(&(owner, entry.key.clone())).cloned();
    }
    let usual_sport: Option<String> = conn
        .query_row(
            "SELECT sport_type FROM activity_metrics WHERE TRIM(sport_type) != ''
             GROUP BY sport_type ORDER BY COUNT(*) DESC, sport_type LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let enabled = |kind: crate::persistence::source_kind::SourceKind| -> Result<bool, String> {
        conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM library_sources WHERE kind = ?1 AND enabled = 1)",
            [kind],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())
    };
    Ok(WeekPlanScreen {
        week: iso(monday),
        slots,
        usual_sport,
        has_intervals: enabled(crate::persistence::source_kind::SourceKind::Intervals)?,
        has_garmin: enabled(crate::persistence::source_kind::SourceKind::Garmin)?,
        exchange_on: exchange_account.is_some(),
    })
}
