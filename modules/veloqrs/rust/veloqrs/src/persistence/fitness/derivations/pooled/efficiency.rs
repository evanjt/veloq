//! A section's efficiency trend and its claim, and the record standing of
//! each section an activity traversed, read from committed rows.

use std::collections::HashSet;

use rusqlite::Connection;

/// The traversals an efficiency trend is drawn from, as a `WHERE` fragment
/// to append after a condition on `sa`: included, timed, with heart rate,
/// and a complete traversal of its section. The trend's read and the
/// examples scan's gate both take this clause, so a section the gate passes
/// is one the trend can judge.
pub(crate) fn efficiency_effort_clause() -> String {
    let complete = crate::persistence::records::complete_traversal_clause("sa", "s");
    format!(
        " AND sa.excluded = 0
          AND sa.lap_time IS NOT NULL AND sa.avg_hr IS NOT NULL
          AND sa.lap_time > 0 AND sa.avg_hr > 0{complete}"
    )
}

/// The efficiency trend for one section, with its name and length handed
/// in: the engine reads those off the in-memory catalogue and a pooled
/// caller off the row, and neither belongs in this query. Only efforts
/// dated at or after `since` are taken, `i64::MIN` for the whole record.
pub(crate) fn section_efficiency_trend(
    conn: &Connection,
    section_id: &str,
    sport_type: &str,
    section_name: &str,
    section_distance_meters: f64,
    since: i64,
) -> Option<crate::FfiEfficiencyTrend> {
    section_efficiency_trend_between(
        conn,
        section_id,
        sport_type,
        section_name,
        section_distance_meters,
        since,
        i64::MAX,
    )
}

/// [`section_efficiency_trend`] over efforts dated from `since` to
/// `until`, both inclusive.
pub(crate) fn section_efficiency_trend_between(
    conn: &Connection,
    section_id: &str,
    sport_type: &str,
    section_name: &str,
    section_distance_meters: f64,
    since: i64,
    until: i64,
) -> Option<crate::FfiEfficiencyTrend> {
    if section_distance_meters <= 0.0 {
        return None;
    }
    let traversals = section_efficiency_traversals(conn, section_id, sport_type, since, until);
    super::super::section_traversals_trend(
        section_id,
        sport_type,
        section_name,
        section_distance_meters,
        &traversals,
    )
}

/// The insight's claim for one section, its recent activities against
/// the ones before them as of the day starting at `today_start`: see
/// [`super::super::efficiency_claim`].
pub(crate) fn section_efficiency_claim(
    conn: &Connection,
    section_id: &str,
    sport_type: &str,
    section_name: &str,
    section_distance_meters: f64,
    today_start: i64,
) -> Option<crate::FfiEfficiencyTrend> {
    if section_distance_meters <= 0.0 {
        return None;
    }
    let traversals =
        section_efficiency_traversals(conn, section_id, sport_type, i64::MIN, i64::MAX);
    super::super::efficiency_claim(
        section_id,
        sport_type,
        section_name,
        section_distance_meters,
        &traversals,
        today_start,
    )
}

/// One sport's complete traversals of a section dated from `since` to
/// `until`, oldest first, in the direction of the latest one.
fn section_efficiency_traversals(
    conn: &Connection,
    section_id: &str,
    sport_type: &str,
    since: i64,
    until: i64,
) -> Vec<super::super::Traversal> {
    // Query section_activities joined with activity_metrics for date,
    // filtering to one sport's complete traversals with both lap_time and
    // avg_hr: a fragment's pace is its own ground's, not the section's,
    // and a ride's pace against a run's is not one series.
    let efforts = efficiency_effort_clause();
    let Ok(mut stmt) = conn
        .prepare(&format!(
            "SELECT sa.lap_time, sa.avg_hr, sa.distance_meters, am.date, sa.avg_power, sa.direction,
                    sa.activity_id
             FROM section_activities sa
             JOIN activity_metrics am ON sa.activity_id = am.activity_id
             LEFT JOIN sections s ON s.id = sa.section_id
             WHERE sa.section_id = ?1
               AND am.sport_type = ?2
               AND am.date >= ?3 AND am.date <= ?4{efforts}
             ORDER BY am.date ASC"
        ))
        .map_err(|e| {
            log::warn!(
                "[fitness] get_section_efficiency_trend: prepare failed for section {}: {}",
                section_id,
                e
            );
        })
    else {
        return Vec::new();
    };

    let rows: Vec<(super::super::Traversal, String)> = match stmt.query_map(
        rusqlite::params![section_id, sport_type, since, until],
        |row| {
            Ok((
                super::super::Traversal {
                    activity_id: row.get(6)?,
                    effort: super::super::Effort {
                        time_secs: row.get(0)?,
                        avg_hr: row.get(1)?,
                        distance_meters: row.get(2)?,
                        date: row.get(3)?,
                        avg_power: row.get(4)?,
                    },
                },
                row.get(5)?,
            ))
        },
    ) {
        Ok(rows) => rows
            .filter_map(|r| match r {
                Ok(row) => Some(row),
                Err(e) => {
                    log::warn!("[fitness] get_section_efficiency_trend: skipping corrupt row for section {}: {}", section_id, e);
                    None
                }
            })
            .collect(),
        Err(e) => {
            log::warn!("[fitness] get_section_efficiency_trend: query_map failed for section {}: {}", section_id, e);
            return Vec::new();
        }
    };

    // One direction of the ground is a different climb from the other, so
    // the trend reads the latest effort's direction, as the ranking does.
    let latest_direction = rows.last().map(|(_, direction)| direction.clone());
    rows.into_iter()
        .filter(|(_, direction)| Some(direction) == latest_direction.as_ref())
        .map(|(traversal, _)| traversal)
        .collect()
}

/// How one traversal stands against the history of its section, direction
/// and sport.
#[derive(Debug, PartialEq)]
pub(crate) struct EncounterStanding {
    pub is_pr: bool,
    pub rank: Option<u32>,
    pub best_time: Option<f64>,
}

/// The record decision for one traversal: `history` holds the laps of the
/// section in this direction and sport as (activity id, time, estimated),
/// the traversal's own among them.
///
/// The laps that may stand for a record are timed on the ground when any
/// is, else the estimated ones, the same tier every record surface applies.
/// An estimated traversal stands only where that tier keeps estimates, and
/// an incomplete one stands nowhere. This activity's own rows are not its
/// rivals, so a lapped session cannot manufacture a record against its own
/// laps, nor lose one.
pub(crate) fn judge_encounter(
    activity_id: &str,
    lap_time: f64,
    complete: bool,
    estimated: bool,
    history: &[(&str, f64, bool)],
    outings: &crate::persistence::records::Outings,
) -> EncounterStanding {
    let standing = crate::persistence::records::standing_tier(history.to_vec(), |lap| lap.2);
    let rivals: Vec<f64> = standing
        .iter()
        .filter(|(id, _, _)| outings.key(id) != outings.key(activity_id))
        .map(|(_, time, _)| *time)
        .collect();
    let best_time = standing.iter().map(|lap| lap.1).min_by(f64::total_cmp);
    let eligible = complete && (!estimated || standing.iter().any(|lap| lap.2));
    let rank = if eligible {
        crate::persistence::records::podium_place(lap_time, &rivals)
    } else {
        None
    };
    let is_pr = eligible
        && crate::persistence::records::holds_section_record(
            lap_time,
            activity_id,
            standing.iter().map(|(id, time, _)| (*id, *time)),
            outings,
        );
    EncounterStanding {
        is_pr,
        rank,
        best_time,
    }
}

/// Every section this activity traversed, with the history each traversal
/// is measured against.
///
/// Two queries on committed rows and no memory tier, which is why the engine
/// method is a one-line delegate to this. `names` is the named overlay, so an
/// auto section the athlete named reads by that name rather than its row's.
pub(crate) fn activity_section_encounters(
    conn: &Connection,
    activity_id: &str,
    names: &std::collections::BTreeMap<String, String>,
) -> Vec<crate::ffi_types::FfiSectionEncounter> {
    use crate::ffi_types::FfiSectionEncounter;

    let visible_filter = "s.disabled = 0 AND s.superseded_by IS NULL";
    // A record is only ever a complete traversal: not a `partial` overlap,
    // and covering enough of the section, the rule the section screen, the
    // ranking and the feed apply. A fragment stays an encounter, takes no
    // trophy, and is never anyone's rival.
    let complete = crate::persistence::records::complete_traversal_clause("sa", "s");
    let sport = crate::persistence::records::activity_sport_sql();
    let current_sport =
        crate::persistence::records::activity_sport_sql_for("current_activity", "current_metrics");

    // Get this activity's traversals with section metadata, a complete
    // traversal ahead of a fragment of the same pair.
    let query = format!(
        "SELECT sa.section_id, s.section_type, COALESCE(s.name, ''), sa.direction,
                sa.distance_meters, COALESCE(sa.lap_time, 0.0), sa.lap_pace,
                (1 = 1{complete}) AS complete, sa.start_index, sa.projected_m,
                s.distance_meters
         FROM section_activities sa
         JOIN sections s ON s.id = sa.section_id
         WHERE sa.activity_id = ?1 AND sa.excluded = 0 AND {visible_filter}
         ORDER BY sa.section_id, sa.direction, complete DESC,
                  CASE WHEN sa.lap_time IS NULL OR sa.lap_time <= 0 THEN 1 ELSE 0 END,
                  CASE WHEN sa.projected_m >= {estimated_from} THEN 1 ELSE 0 END,
                  sa.lap_time ASC",
        estimated_from = crate::persistence::sections::lap_timing::ESTIMATED_FROM_PROJECTED_M
    );

    let mut stmt = match conn.prepare(&query) {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };

    struct Traversal {
        section_id: String,
        section_type: String,
        section_name: String,
        direction: String,
        /// The pass's own GPS distance. Only the pace of the lap is read from
        /// it, and only for a partial pass.
        distance_meters: f64,
        /// The section's length, which every pace of a whole pass is over.
        section_m: f64,
        lap_time: f64,
        lap_pace: f64,
        complete: bool,
        start_index: u32,
        estimated: bool,
    }

    let passes: Vec<Traversal> = stmt
        .query_map(rusqlite::params![activity_id], |row| {
            let direction: String = row.get(3)?;
            let distance_meters: f64 = row.get(4)?;
            let lap_time: f64 = row.get(5)?;
            let stored: Option<f64> = row.get(6)?;
            let section_m: f64 = row.get(10)?;
            let lap_pace = crate::persistence::sections::lap_timing::stored_or_over(
                stored,
                &direction,
                lap_time,
                section_m,
                distance_meters,
            );
            Ok(Traversal {
                section_id: row.get(0)?,
                section_type: row.get(1)?,
                section_name: row.get(2)?,
                direction,
                distance_meters,
                section_m,
                lap_time,
                lap_pace,
                complete: row.get(7)?,
                start_index: row.get::<_, i64>(8)?.max(0) as u32,
                estimated: crate::persistence::sections::lap_timing::is_estimated(row.get(9)?),
            })
        })
        .ok()
        .map(|rows| {
            rows.filter_map(|r| r.ok())
                .map(|mut pass: Traversal| {
                    if let Some(name) = names.get(&pass.section_id) {
                        pass.section_name = name.clone();
                    }
                    pass
                })
                .collect()
        })
        .unwrap_or_default();

    // A pair is placed where the track first enters it, whichever lap is
    // the best-timed one.
    let mut first_entry: std::collections::HashMap<(String, String), u32> =
        std::collections::HashMap::new();
    for pass in &passes {
        first_entry
            .entry((pass.section_id.clone(), pass.direction.clone()))
            .and_modify(|first| *first = (*first).min(pass.start_index))
            .or_insert(pass.start_index);
    }

    // Best-timed first, so the first pass of a pair represents it.
    let mut seen_pairs: HashSet<(String, String)> = HashSet::new();
    let complete_sections: HashSet<String> = passes
        .iter()
        .filter(|t| t.complete)
        .map(|t| t.section_id.clone())
        .collect();
    let mut traversals: Vec<Traversal> = passes
        .into_iter()
        .filter(|t| t.complete || !complete_sections.contains(t.section_id.as_str()))
        .filter(|t| seen_pairs.insert((t.section_id.clone(), t.direction.clone())))
        .map(|mut t| {
            if let Some(first) = first_entry.get(&(t.section_id.clone(), t.direction.clone())) {
                t.start_index = *first;
            }
            t
        })
        .collect();
    traversals.sort_by(|a, b| {
        (a.start_index, &a.section_id, &a.direction).cmp(&(
            b.start_index,
            &b.section_id,
            &b.direction,
        ))
    });

    let mut encounters = Vec::new();
    let now = crate::clock::Clock::now().now_wall_seconds;
    let sport_name = crate::persistence::activities::pooled::activity_sport(conn, activity_id)
        .unwrap_or_default();

    for trav in &traversals {
        // History for this (section, direction), in this activity's sport: a
        // run's progress over shared ground is its own, not the rides'.
        let history_query = format!(
            "SELECT sa.lap_time, sa.activity_id, COALESCE(a.start_date, 0) as act_date,
                    sa.projected_m
             FROM section_activities sa
             JOIN activities a ON a.id = sa.activity_id
             LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
             LEFT JOIN sections s ON s.id = sa.section_id
             WHERE sa.section_id = ?1 AND sa.direction = ?2
               AND {sport} = (
                   SELECT {current_sport}
                   FROM activities current_activity
                   LEFT JOIN activity_metrics current_metrics
                     ON current_metrics.activity_id = current_activity.id
                   WHERE current_activity.id = ?3)
               AND sa.excluded = 0 AND sa.lap_time IS NOT NULL AND sa.lap_time > 0{complete}
             ORDER BY act_date ASC"
        );

        let mut history_times: Vec<f64> = Vec::new();
        let mut history_ids: Vec<String> = Vec::new();
        let mut history_dates: Vec<f64> = Vec::new();
        let mut history_estimated: Vec<bool> = Vec::new();

        if trav.direction != "partial" {
            let mut hist_stmt = match conn.prepare(&history_query) {
                Ok(s) => s,
                Err(_) => continue,
            };
            if let Ok(rows) = hist_stmt.query_map(
                rusqlite::params![trav.section_id, trav.direction, activity_id],
                |row| {
                    Ok((
                        row.get::<_, f64>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)? as f64,
                        crate::persistence::sections::lap_timing::is_estimated(row.get(3)?),
                    ))
                },
            ) {
                for (time, id, date, estimated) in rows.flatten() {
                    history_times.push(time);
                    history_ids.push(id);
                    history_dates.push(date);
                    history_estimated.push(estimated);
                }
            }
        }
        debug_assert_eq!(history_times.len(), history_ids.len());

        let laps: Vec<(&str, f64, bool)> = history_ids
            .iter()
            .map(String::as_str)
            .zip(history_times.iter().copied())
            .zip(history_estimated.iter().copied())
            .map(|((id, time), estimated)| (id, time, estimated))
            .collect();
        let EncounterStanding {
            is_pr,
            rank,
            best_time,
        } = judge_encounter(
            activity_id,
            trav.lap_time,
            trav.complete,
            trav.estimated,
            &laps,
            &crate::persistence::ride_identity::outings_among(
                conn,
                laps.iter().map(|(id, _, _)| *id).chain([activity_id]),
            ),
        );

        let own_start = history_ids
            .iter()
            .position(|id| id == activity_id)
            .map_or(f64::NAN, |at| history_dates[at]);
        let is_recent_pr = crate::persistence::records::is_recent_when_record(
            is_pr,
            own_start,
            now,
            crate::persistence::records::RECENT_RECORD_WINDOW_DAYS,
        );

        let (lap_pace_metric_text, lap_pace_imperial_text) =
            crate::units::sport_pace_text(trav.lap_pace, &sport_name).unzip();
        // Every pace on the row is the same rule as the lap's stored pace: the
        // section's length over the time, so one lap shows one pace.
        let pace_of = |time: f64| {
            crate::persistence::sections::lap_timing::pace_over(
                &trav.direction,
                time,
                trav.section_m,
                trav.distance_meters,
            )
        };
        let (best_pace_metric_text, best_pace_imperial_text) = best_time
            .and_then(|best| crate::units::sport_pace_text(pace_of(best), &sport_name))
            .unzip();
        let (history_pace_metric_texts, history_pace_imperial_texts): (Vec<_>, Vec<_>) =
            if crate::sport::reads_as_pace(&sport_name) {
                let is_swim = crate::sport::is_swimming(&sport_name);
                history_times
                    .iter()
                    .map(|time| {
                        let speed = pace_of(*time);
                        (
                            crate::units::format_sport_pace(speed, is_swim, true),
                            crate::units::format_sport_pace(speed, is_swim, false),
                        )
                    })
                    .unzip()
            } else {
                (Vec::new(), Vec::new())
            };
        encounters.push(FfiSectionEncounter {
            section_id: trav.section_id.clone(),
            section_type: trav.section_type.clone(),
            section_name: trav.section_name.clone(),
            direction: trav.direction.clone(),
            distance_meters: trav.distance_meters,
            start_index: trav.start_index,
            lap_time: trav.lap_time,
            lap_pace: trav.lap_pace,
            lap_pace_metric_text,
            lap_pace_imperial_text,
            is_pr,
            is_recent_pr,
            is_complete: trav.complete,
            rank,
            best_time,
            best_pace_metric_text,
            best_pace_imperial_text,
            visit_count: history_times.len() as u32,
            history_times,
            history_pace_metric_texts,
            history_pace_imperial_texts,
            history_activity_ids: history_ids,
            history_dates,
        });
    }

    encounters
}
