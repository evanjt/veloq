use rusqlite::{Connection, params};

use crate::{SectionLap, SectionPerformanceRecord, SectionPerformanceResult};

/// The order a section's records are read in: by activity date, then by
/// activity id, so two outings that share a start second are read in the
/// same order whatever order they were collected in.
pub(crate) fn record_order(
    a: &SectionPerformanceRecord,
    b: &SectionPerformanceRecord,
) -> std::cmp::Ordering {
    a.activity_date
        .cmp(&b.activity_date)
        .then_with(|| a.activity_id.cmp(&b.activity_id))
}

/// One stored traversal of a section, as the computation needs it.
pub(crate) struct Portion {
    pub activity_id: String,
    pub direction: String,
    pub start_index: u32,
    pub end_index: u32,
    pub distance_meters: f64,
    pub lap_time: Option<f64>,
    pub lap_pace: Option<f64>,
    pub avg_hr: Option<f64>,
    pub avg_power: Option<f64>,
    pub coverage: Option<f64>,
    /// Metres the time was projected to reach a gate; `None` when it was
    /// timed between both.
    pub projected_m: Option<f64>,
    pub excluded: bool,
    /// Climb rate over the traversal in metres per hour, set by [`portions`]
    /// for a section's portion and `None` for a route's.
    pub climb_rate: Option<f64>,
    /// Outside a route's distance band; false for a section's portion.
    pub outside_distance_band: bool,
    /// A route attempt's match; `None` for a section's portion.
    pub match_percentage: Option<f64>,
}

/// Which junction rows a portion read takes: the ones that count, or the
/// ones the athlete excluded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rows {
    Included,
    Excluded,
}

impl Rows {
    fn clause(self) -> &'static str {
        match self {
            Rows::Included => "AND sa.excluded = 0",
            Rows::Excluded => "AND sa.excluded = 1",
        }
    }
}

/// What a section with no traversals answers, and what every failed read
/// answers, rather than a shape with zeroes a caller would read as a
/// section nobody has ridden.
pub(crate) fn empty() -> SectionPerformanceResult {
    SectionPerformanceResult::default()
}

/// The section's canonical distance, which is what decides whether a lap
/// covered enough of it to be a record.
pub(crate) fn section_distance(conn: &Connection, section_id: &str) -> Option<f64> {
    conn.query_row(
        "SELECT distance_meters FROM sections WHERE id = ?",
        params![section_id],
        |row| row.get::<_, f64>(0),
    )
    .ok()
}

/// The traversals of a section `rows` names, optionally narrowed to one
/// sport, in the order the records are built from.
pub(crate) fn portions(
    conn: &Connection,
    section_id: &str,
    sport_type_filter: Option<&str>,
    rows: Rows,
) -> Vec<Portion> {
    let read = |sql: &str, params: &[&dyn rusqlite::types::ToSql]| -> Vec<Portion> {
        let mut stmt = match conn.prepare(sql) {
            Ok(stmt) => stmt,
            Err(e) => {
                log::warn!("Failed to prepare portion query: {}", e);
                return Vec::new();
            }
        };
        let rows = stmt.query_map(params, |row| {
            Ok(Portion {
                activity_id: row.get(0)?,
                direction: row.get(1)?,
                start_index: row.get(2)?,
                end_index: row.get(3)?,
                distance_meters: row.get(4)?,
                lap_time: row.get(5)?,
                lap_pace: row.get(6)?,
                avg_hr: row.get(7)?,
                avg_power: row.get(8)?,
                coverage: row.get(9)?,
                projected_m: row.get(11)?,
                excluded: row.get::<_, i64>(10)? != 0,
                climb_rate: None,
                outside_distance_band: false,
                match_percentage: None,
            })
        });
        match rows {
            Ok(rows) => rows
                .filter_map(|row| match row {
                    Ok(portion) => Some(portion),
                    Err(e) => {
                        log::warn!("Failed to deserialize portion row: {}", e);
                        None
                    }
                })
                .collect(),
            Err(e) => {
                log::warn!("Failed to query portions: {}", e);
                Vec::new()
            }
        }
    };

    const COLUMNS: &str = "sa.activity_id, sa.direction, sa.start_index, sa.end_index,
                    sa.distance_meters, sa.lap_time, sa.lap_pace, sa.avg_hr, sa.avg_power,
                    sa.coverage, sa.excluded, sa.projected_m";
    let excluded = rows.clause();
    let activity_sport = crate::persistence::records::activity_sport_sql();
    match sport_type_filter {
        Some(sport) => read(
            &format!(
                "SELECT {COLUMNS}
                 FROM section_activities sa
                 JOIN activities a ON a.id = sa.activity_id
                 LEFT JOIN activity_metrics am ON sa.activity_id = am.activity_id
                 WHERE sa.section_id = ? AND {activity_sport} = ? {excluded}
                 ORDER BY sa.activity_id, sa.start_index"
            ),
            &[&section_id, &sport],
        ),
        None => read(
            &format!(
                "SELECT {COLUMNS}
                 FROM section_activities sa
                 WHERE sa.section_id = ? {excluded}
                 ORDER BY sa.activity_id, sa.start_index"
            ),
            &[&section_id],
        ),
    }
}

/// Sets each timed portion's climb rate, reading each activity's track
/// and clock once. Only a read that draws the rates asks for it: a read
/// of passes that have no lap time needs none. A lift, and a portion of an activity with no recorded
/// elevation, keeps `None`.
pub(crate) fn fill_climb_rates(conn: &Connection, section_id: &str, portions: &mut [Portion]) {
    use crate::persistence::sections::lap_climb;
    if portions.iter().all(|p| p.lap_time.is_none()) || lap_climb::is_lift(conn, section_id) {
        return;
    }
    let mut series: std::collections::HashMap<String, Option<lap_climb::ClimbSeries>> =
        std::collections::HashMap::new();
    for portion in portions.iter_mut() {
        let Some(lap_time) = portion.lap_time.filter(|t| *t > 0.0) else {
            continue;
        };
        let found = series
            .entry(portion.activity_id.clone())
            .or_insert_with(|| lap_climb::series_of(conn, &portion.activity_id));
        portion.climb_rate = found.as_ref().and_then(|s| {
            s.rate(
                portion.start_index,
                portion.end_index,
                lap_time,
                crate::persistence::sections::lap_timing::is_estimated(portion.projected_m),
            )
        });
    }
}

/// How many untimed passes of a section count as traversals over the
/// range: included, complete ones, dated at or after `since`, optionally
/// of one sport. The lap list shows every untimed pass; this is the
/// number the section's list row and the chart's laps are counted by.
pub(crate) fn untimed_traversals(
    conn: &Connection,
    section_id: &str,
    sport_type_filter: Option<&str>,
    since: i64,
    until: i64,
) -> u32 {
    let activity_sport = crate::persistence::records::activity_sport_sql();
    let complete = crate::persistence::records::complete_traversal_clause("sa", "s");
    conn.query_row(
        &format!(
            "SELECT COUNT(*)
             FROM section_activities sa
             JOIN sections s ON s.id = sa.section_id
             JOIN activities a ON a.id = sa.activity_id
             JOIN activity_metrics am ON am.activity_id = sa.activity_id
             WHERE sa.section_id = ?1 AND sa.excluded = 0
               AND (sa.lap_time IS NULL OR sa.lap_pace IS NULL OR sa.lap_time <= 0)
               AND (?2 IS NULL OR {activity_sport} = ?2)
               AND am.date >= ?3 AND am.date <= ?4{complete}"
        ),
        params![section_id, sport_type_filter, since, until],
        |row| row.get::<_, u32>(0),
    )
    .unwrap_or_else(|e| {
        log::warn!("Failed to count untimed traversals: {}", e);
        0
    })
}

/// The name and date the record carries, for an activity the portions name.
pub(crate) fn activity_meta(conn: &Connection, activity_id: &str) -> Option<(String, i64)> {
    conn.query_row(
        "SELECT name, date FROM activity_metrics WHERE activity_id = ?",
        params![activity_id],
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
    )
    .ok()
}

/// Every sport that has taken the section, and how many outings each
/// made that count, most first, ties by name. A sport whose every lap is
/// excluded is listed at none, so its laps can still be found and
/// restored under its own chip.
pub(crate) fn sports(conn: &Connection, section_id: &str) -> Vec<(String, u32)> {
    let sport = crate::persistence::records::activity_sport_sql();
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT {sport},
                COUNT(DISTINCT CASE WHEN sa.excluded = 0 THEN sa.activity_id END) AS outings
         FROM section_activities sa
         JOIN activities a ON a.id = sa.activity_id
         LEFT JOIN activity_metrics am ON am.activity_id = sa.activity_id
         WHERE sa.section_id = ?
         GROUP BY 1
         ORDER BY outings DESC, 1 ASC"
    )) else {
        return Vec::new();
    };
    stmt.query_map(params![section_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, u32>(1)?))
    })
    .map(|rows| rows.filter_map(Result::ok).collect())
    .unwrap_or_default()
}

/// The stored time stream and the track length it has to match.
pub(crate) fn time_stream(
    conn: &Connection,
    activity_id: &str,
) -> Option<(Vec<u32>, Option<usize>)> {
    let blob: Vec<u8> = conn
        .query_row(
            "SELECT times FROM time_streams WHERE activity_id = ?",
            params![activity_id],
            |row| row.get(0),
        )
        .ok()?;
    let times: Vec<u32> = match crate::persistence::codec::deserialize(&blob) {
        Ok(times) => times,
        Err(e) => {
            log::error!("time_streams {activity_id}: times decode failed: {e}");
            return None;
        }
    };
    let points = conn
        .query_row(
            "SELECT point_count FROM gps_tracks WHERE activity_id = ?",
            params![activity_id],
            |row| row.get::<_, i64>(0),
        )
        .ok()
        .map(|n| n as usize);
    Some((times, points))
}

/// Build the records, the per-direction bests and the direction stats from
/// the portions. The rules are the ones the screen depends on: a partial
/// traversal is never a record, and neither is a lap that covers too little
/// of the section.
pub(crate) fn performances<M>(
    section_distance: f64,
    portions: Vec<Portion>,
    meta_of: M,
) -> SectionPerformanceResult
where
    M: Fn(&str) -> Option<(String, i64)>,
{
    use std::collections::HashMap;

    let mut by_activity: HashMap<String, Vec<Portion>> = HashMap::new();
    for portion in portions {
        by_activity
            .entry(portion.activity_id.clone())
            .or_default()
            .push(portion);
    }

    let records: Vec<SectionPerformanceRecord> = by_activity
        .iter()
        .filter_map(|(activity_id, portions)| {
            let (activity_name, activity_date) = meta_of(activity_id)?;
            let laps: Vec<SectionLap> = portions
                .iter()
                .filter_map(|portion| {
                    // A pass the lap backfill has not timed, or cannot time
                    // between the section's gates, is not a lap.
                    let (lap_time, lap_pace) = portion.lap_time.zip(portion.lap_pace)?;
                    if lap_time <= 0.0 {
                        return None;
                    }
                    Some(SectionLap {
                        // Keyed the way the junction row is, so an
                        // included and an excluded lap of one activity
                        // never share an id and an exclusion moves no
                        // other lap's.
                        id: format!("{}_lap{}", activity_id, portion.start_index),
                        activity_id: activity_id.to_string(),
                        time: lap_time,
                        pace: lap_pace,
                        distance: portion.distance_meters,
                        direction: portion.direction.clone(),
                        start_index: portion.start_index,
                        end_index: portion.end_index,
                        avg_hr: portion.avg_hr,
                        avg_power: portion.avg_power,
                        coverage: portion.coverage,
                        excluded: portion.excluded,
                        outside_distance_band: portion.outside_distance_band,
                        match_percentage: portion.match_percentage,
                        is_record: false,
                        is_recent_record: false,
                        estimated: crate::persistence::sections::lap_timing::is_estimated(
                            portion.projected_m,
                        ),
                        vam_m_per_h: portion.climb_rate,
                        vertical_w_per_kg: portion
                            .climb_rate
                            .map(crate::metrics::vertical_power::watts_per_kg_of_vam),
                        // The section read stamps pace text for its sport.
                        pace_text: None,
                    })
                })
                .collect();

            if laps.is_empty() {
                return None;
            }

            let lap_count = laps.len() as u32;
            let (best_forward, best_reverse) = super::direction_best_laps(&laps, section_distance);
            let avg_time = laps.iter().map(|l| l.time).sum::<f64>() / lap_count as f64;
            let avg_pace = laps.iter().map(|l| l.pace).sum::<f64>() / lap_count as f64;
            let direction = laps
                .first()
                .map(|l| l.direction.clone())
                .unwrap_or_else(|| "same".to_string());
            let best_lap = if direction == "reverse" {
                best_reverse.or(best_forward)
            } else {
                best_forward.or(best_reverse)
            };
            let (best_time, best_pace) = best_lap
                .map(|lap| (lap.time, lap.pace))
                .unwrap_or((0.0, 0.0));
            let best_estimated = best_lap.is_some_and(|lap| lap.estimated);
            let best_forward_time = best_forward.map(|lap| lap.time);
            let best_reverse_time = best_reverse.map(|lap| lap.time);

            Some(SectionPerformanceRecord {
                avg_pace_text: None,
                best_pace_text: None,
                activity_id: activity_id.to_string(),
                activity_name,
                activity_date: crate::WholeNumber(activity_date),
                laps,
                lap_count,
                best_time,
                best_pace,
                best_forward_time,
                best_reverse_time,
                best_estimated,
                avg_time,
                avg_pace,
                direction,
                section_distance,
            })
        })
        .collect();

    summarise(section_distance, records)
}

/// The counted passes of a section that have no lap time, as records of
/// partial laps: a pass that crosses no gate, or that the lap backfill has
/// not timed yet. A partial lap has no time or pace, is never a record,
/// and is read by the lap list alone.
pub(crate) fn untimed<M>(
    section_distance: f64,
    portions: Vec<Portion>,
    meta_of: M,
) -> Vec<SectionPerformanceRecord>
where
    M: Fn(&str) -> Option<(String, i64)>,
{
    let untimed = portions.into_iter().filter(|portion| {
        portion
            .lap_time
            .zip(portion.lap_pace)
            .is_none_or(|(time, _)| time <= 0.0)
    });
    let mut by_activity: Vec<(String, Vec<SectionLap>)> = Vec::new();
    for portion in untimed {
        let lap = SectionLap {
            id: format!("{}_lap{}", portion.activity_id, portion.start_index),
            activity_id: portion.activity_id.clone(),
            time: 0.0,
            pace: 0.0,
            distance: portion.distance_meters,
            direction: "partial".to_string(),
            start_index: portion.start_index,
            end_index: portion.end_index,
            avg_hr: portion.avg_hr,
            avg_power: portion.avg_power,
            coverage: portion.coverage,
            excluded: false,
            outside_distance_band: false,
            match_percentage: None,
            is_record: false,
            is_recent_record: false,
            estimated: false,
            vam_m_per_h: None,
            vertical_w_per_kg: None,
            pace_text: None,
        };
        match by_activity
            .iter_mut()
            .find(|(id, _)| *id == portion.activity_id)
        {
            Some((_, laps)) => laps.push(lap),
            None => by_activity.push((portion.activity_id, vec![lap])),
        }
    }
    by_activity
        .into_iter()
        .filter_map(|(activity_id, laps)| {
            let (activity_name, activity_date) = meta_of(&activity_id)?;
            Some(SectionPerformanceRecord {
                avg_pace_text: None,
                best_pace_text: None,
                lap_count: laps.len() as u32,
                laps,
                activity_id,
                activity_name,
                activity_date: crate::WholeNumber(activity_date),
                best_time: 0.0,
                best_pace: 0.0,
                best_forward_time: None,
                best_reverse_time: None,
                best_estimated: false,
                avg_time: 0.0,
                avg_pace: 0.0,
                direction: "partial".to_string(),
                section_distance,
            })
        })
        .collect()
}

/// `result` with the copies among its activities named, so a record
/// judgement over it takes a copy for the outing it copies.
pub(crate) fn with_outings(
    conn: &Connection,
    mut result: SectionPerformanceResult,
) -> SectionPerformanceResult {
    let outings = crate::persistence::ride_identity::outings_among(
        conn,
        result.records.iter().map(|r| r.activity_id.as_str()),
    );
    result.outing_copies = outings.copies();
    result
}

/// The bests and direction stats over a set of records, which are what
/// the screen reads beside them. A ranged view passes the records inside
/// its range, so its bests and averages are of the laps it plots.
pub(crate) fn summarise(
    section_distance: f64,
    mut records: Vec<SectionPerformanceRecord>,
) -> SectionPerformanceResult {
    records.sort_by(record_order);

    let mut best_fwd: Option<(usize, f64, f64, bool)> = None;
    let mut best_rev: Option<(usize, f64, f64, bool)> = None;
    let mut fwd_laps: Vec<(f64, f64)> = Vec::new();
    let mut fwd_last_date: Option<i64> = None;
    let mut rev_laps: Vec<(f64, f64)> = Vec::new();
    let mut rev_last_date: Option<i64> = None;

    for (i, record) in records.iter().enumerate() {
        for lap in &record.laps {
            if lap.direction == "partial" || !lap.time.is_finite() || lap.time <= 0.0 {
                continue;
            }
            if !lap.counts_for_record(section_distance) {
                continue;
            }
            let (laps, last_date, best) = if lap.direction == "reverse" {
                (&mut rev_laps, &mut rev_last_date, &mut best_rev)
            } else {
                (&mut fwd_laps, &mut fwd_last_date, &mut best_fwd)
            };
            // A lap's pace times its time is the distance its pace was taken over:
            // the section's length for a pass, its own ground for a route attempt.
            laps.push((lap.time, lap.pace * lap.time));
            *last_date = Some(last_date.map_or(record.activity_date.0, |d: i64| {
                d.max(record.activity_date.0)
            }));
            if best
                .is_none_or(|(_, _, time, estimated)| (lap.estimated, lap.time) < (estimated, time))
            {
                *best = Some((i, lap.pace, lap.time, lap.estimated));
            }
        }
    }

    let best_in = |best: Option<(usize, f64, f64, bool)>, direction: &str| {
        best.map(|(idx, pace, time, estimated)| {
            let mut r = records[idx].clone();
            r.best_time = time;
            r.best_pace = pace;
            r.best_estimated = estimated;
            r.direction = direction.to_string();
            r
        })
    };
    let stats_of = |laps: &[(f64, f64)], last: Option<i64>| {
        (!laps.is_empty()).then(|| super::direction_stats(laps, last, 0))
    };

    let mut result = SectionPerformanceResult {
        best_forward_record: best_in(best_fwd, "same"),
        best_reverse_record: best_in(best_rev, "reverse"),
        forward_stats: stats_of(&fwd_laps, fwd_last_date),
        reverse_stats: stats_of(&rev_laps, rev_last_date),
        records,
        ..Default::default()
    };
    crate::persistence::records::stamp_section_bests(&mut result);
    result
}
