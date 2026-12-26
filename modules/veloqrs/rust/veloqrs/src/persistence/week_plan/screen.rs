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
}

/// One day of a week, or the lines on no day.
#[derive(Debug, Clone, PartialEq, serde::Serialize, uniffi::Record)]
#[serde(rename_all = "camelCase")]
#[uniffi(name = "FfiWeekPlanSlot")]
pub struct WeekPlanSlot {
    /// `None` for the athlete's lines on any day of the week.
    /// Unit: iso_date.
    pub day: Option<String>,
    /// The source's entries, then the athlete's lines.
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
}

pub(super) fn activity_named(
    conn: &Connection,
    id: &str,
) -> Result<Option<WeekPlanActivity>, String> {
    conn.query_row(
        "SELECT name, moving_time FROM activity_metrics WHERE activity_id = ?1",
        [id],
        |row| {
            Ok(WeekPlanActivity {
                id: id.to_owned(),
                name: row.get(0)?,
                moving_time: row.get::<_, f64>(1)?,
            })
        },
    )
    .optional()
    .map_err(|e| e.to_string())
}

/// One week, any day of it, by day: the source's workouts and races, then the
/// athlete's lines, each with the activities that answered it. Notes, targets
/// and every other category of the source's calendar are not entries.
pub fn week_screen(conn: &Connection, week: &str) -> Result<WeekPlanScreen, String> {
    use crate::persistence::calendar::{FfiPlanOwner, FfiPlannedCategory};

    let monday = parse_day(&week_of(week)?)?;
    let sunday = monday + Duration::days(6);
    let start = monday.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp();
    let end = sunday
        .and_hms_opt(23, 59, 59)
        .unwrap()
        .and_utc()
        .timestamp();

    let mut slots: Vec<WeekPlanSlot> = std::iter::once(None)
        .chain((0..7).map(|n| Some(iso(monday + Duration::days(n)))))
        .map(|day| WeekPlanSlot {
            day,
            entries: Vec::new(),
            other_activities: Vec::new(),
        })
        .collect();
    let slot_of = |day: Option<&str>| match day {
        None => Some(0),
        Some(day) => {
            let offset = (parse_day(day).ok()? - monday).num_days();
            (0..7).contains(&offset).then(|| offset as usize + 1)
        }
    };

    let mut answered = std::collections::HashSet::new();
    let events = crate::persistence::calendar::pooled::source_events_answered(conn, start, end)
        .map_err(|e| e.to_string())?;
    let mut place = |slots: &mut Vec<WeekPlanSlot>, day: Option<&str>, entry: WeekPlanEntry| {
        if let Some(i) = slot_of(day) {
            for a in &entry.activities {
                answered.insert(a.id.clone());
            }
            slots[i].entries.push(entry);
        }
    };
    let named = |ids: &[String]| -> Result<Vec<WeekPlanActivity>, String> {
        let mut named = Vec::new();
        for id in ids {
            named.extend(activity_named(conn, id)?);
        }
        Ok(named)
    };
    for (event, activity_ids) in events.into_iter().filter(|(e, _)| {
        matches!(
            e.category,
            FfiPlannedCategory::Workout | FfiPlannedCategory::Race
        )
    }) {
        let activities = named(&activity_ids)?;
        let day = event.day.clone();
        place(
            &mut slots,
            Some(&day),
            WeekPlanEntry {
                key: event.key,
                owner: FfiPlanOwner::Source,
                editable: false,
                sport: event.sport,
                name: event.name,
                line: None,
                activities,
                planned_moving_time: event.moving_time,
                planned_distance: event.distance,
            },
        );
    }
    for line in list_week(conn, week)? {
        let activities = named(&line.activity_ids)?;
        let name = if line.text.is_empty() {
            line.saved_workout_name.clone().unwrap_or_default()
        } else {
            line.text.clone()
        };
        let day = line.day.clone();
        place(
            &mut slots,
            day.as_deref(),
            WeekPlanEntry {
                key: line.id.clone(),
                owner: FfiPlanOwner::Athlete,
                editable: true,
                sport: line.sport.clone(),
                name,
                activities,
                planned_moving_time: planned_seconds_of(&line),
                planned_distance: line.planned_metres,
                line: Some(line),
            },
        );
    }

    let mut stmt = conn
        .prepare(
            "SELECT activity_id, name, moving_time, date FROM activity_metrics
             WHERE date BETWEEN ?1 AND ?2 ORDER BY date, activity_id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([start, end], |row| {
            Ok((
                WeekPlanActivity {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    moving_time: row.get::<_, f64>(2)?,
                },
                row.get::<_, i64>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (activity, date) = row.map_err(|e| e.to_string())?;
        let Some(at) = chrono::DateTime::from_timestamp(date, 0) else {
            continue;
        };
        if answered.contains(&activity.id) {
            continue;
        }
        if let Some(i) = slot_of(Some(&at.format(DAY_FORMAT).to_string())) {
            slots[i].other_activities.push(activity);
        }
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
    })
}
