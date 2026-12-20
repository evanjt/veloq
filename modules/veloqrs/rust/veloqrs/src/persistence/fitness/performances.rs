//! Route and section performance queries.
//!
//! Includes time-stream management, backfill, and performance-record computation
//! for both route groups and detected sections (including their excluded variants).

use crate::persistence::schema_info;
use crate::persistence::sql::question_marks;
use crate::{
    ActivityMetrics, Direction, DirectionStats, RoutePerformance, RoutePerformanceResult,
    SectionLap, SectionPerformanceResult,
};
use rusqlite::params;
use std::collections::{HashMap, HashSet};

use super::super::PersistentEngine;

/// Direction stats over the counted attempts, each a (time, distance) pair.
/// The average speed is total distance over total time, so it agrees with the
/// average time and distance shown beside it, for a route and a section alike.
fn direction_stats(
    counted: &[(f64, f64)],
    last_activity: Option<i64>,
    outside_band_count: u32,
) -> DirectionStats {
    let count = counted.len() as u32;
    let total_time = counted.iter().map(|(time, _)| time).sum::<f64>();
    let total_distance = counted.iter().map(|(_, distance)| distance).sum::<f64>();
    DirectionStats {
        avg_pace_text: None,
        avg_time: (count > 0).then(|| total_time / f64::from(count)),
        last_activity: last_activity.map(crate::WholeNumber),
        count,
        avg_speed: (total_time > 0.0).then(|| total_distance / total_time),
        outside_band_count,
    }
}

/// Attempts on a route and where one of them sits among them.
/// The count is the comparable performances; the percentile is the
/// share of the others slower than `current_activity_id`, `None` when it is not
/// one of them or there are too few for a percentile.
fn attempt_standing(
    performances: &[RoutePerformance],
    current_activity_id: Option<&str>,
) -> (u32, Option<f64>) {
    let timed: Vec<&RoutePerformance> = performances
        .iter()
        .filter(|p| p.moving_time > 0 && p.distance > 0.0)
        .collect();
    let count = timed.len() as u32;
    let current = current_activity_id
        .and_then(|id| timed.iter().find(|p| p.activity_id == id))
        .map(|p| p.moving_time);
    let percentile = current.and_then(|moving_time| {
        let slower = timed.iter().filter(|p| p.moving_time > moving_time).count();
        crate::persistence::records::share_slower(slower, count)
    });
    (count, percentile)
}

pub(crate) fn direction_best_laps(
    laps: &[SectionLap],
    section_distance: f64,
) -> (Option<&SectionLap>, Option<&SectionLap>) {
    let eligible = |lap: &&SectionLap| {
        lap.time.is_finite() && lap.time > 0.0 && lap.counts_for_record(section_distance)
    };
    let best = |direction: &str| {
        laps.iter()
            .filter(|lap| lap.direction == direction && eligible(lap))
            .min_by(|a, b| {
                a.estimated
                    .cmp(&b.estimated)
                    .then(a.time.total_cmp(&b.time))
            })
    };
    (best("same"), best("reverse"))
}

/// The section performance computation, over borrowed rows rather than over the
/// engine's memory tier, so the write lock is not part of answering it.
///
/// Everything it needs is in SQLite: the portions, the activity's name and
/// date, and the time stream a row with no cached `lap_time` falls back to.
/// The engine passes lookups that read its caches first, a pooled reader passes
/// lookups that read the connection, and `pooled_section_performances_match_the
/// _ones_a_lock_holder_gets` holds the two together.
pub(crate) mod laps {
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
                            estimated: crate::persistence::sections::lap_timing::is_estimated(
                                portion.projected_m,
                            ),
                            vam_m_per_h: portion.climb_rate,
                            vertical_w_per_kg: portion
                                .climb_rate
                                .map(crate::metrics::vertical_power::watts_per_kg_of_vam),
                        })
                    })
                    .collect();

                if laps.is_empty() {
                    return None;
                }

                let lap_count = laps.len() as u32;
                let (best_forward, best_reverse) =
                    super::direction_best_laps(&laps, section_distance);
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
                estimated: false,
                vam_m_per_h: None,
                vertical_w_per_kg: None,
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
                laps.push((lap.time, lap.distance));
                *last_date = Some(last_date.map_or(record.activity_date.0, |d: i64| {
                    d.max(record.activity_date.0)
                }));
                if best.is_none_or(|(_, _, time, estimated)| {
                    (lap.estimated, lap.time) < (estimated, time)
                }) {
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
}

/// The section performance read on a pooled connection, with no engine lock.
pub(crate) mod pooled {
    use std::sync::Arc;

    use rusqlite::Connection;

    use crate::SectionPerformanceResult;

    thread_local! {
        static COMPUTATIONS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    }

    #[cfg(test)]
    pub(crate) fn reset_test_computations() {
        COMPUTATIONS.with(|count| count.set(0));
    }

    /// How many performance results this thread has computed in full on a
    /// pooled connection.
    pub(crate) fn computations() -> usize {
        COMPUTATIONS.with(std::cell::Cell::get)
    }

    pub(crate) fn cached_section_performances(
        conn: &Connection,
        section_id: &str,
        sport_type_filter: Option<&str>,
    ) -> Arc<SectionPerformanceResult> {
        let key = match sport_type_filter {
            Some(sport) => format!("{section_id}:{sport}"),
            None => section_id.to_string(),
        };
        crate::persistence::read_cache::performances(conn, &key, || {
            section_performances(conn, section_id, sport_type_filter)
        })
    }

    /// The excluded traversals of a section under one sport filter, cached
    /// until the database moves, so the several reads a screen makes of them
    /// decode each activity's track once.
    pub(crate) fn cached_excluded_section_performances(
        conn: &Connection,
        section_id: &str,
        sport_type_filter: Option<&str>,
    ) -> Arc<SectionPerformanceResult> {
        let key = format!("{section_id}:{}:excluded", sport_type_filter.unwrap_or(""));
        crate::persistence::read_cache::performances(conn, &key, || {
            section_performances_of(
                conn,
                section_id,
                sport_type_filter,
                super::laps::Rows::Excluded,
            )
        })
    }

    /// The same answer [`PersistentEngine::get_section_performances_filtered`]
    /// gives, read from SQLite alone.
    pub(crate) fn section_performances(
        conn: &Connection,
        section_id: &str,
        sport_type_filter: Option<&str>,
    ) -> SectionPerformanceResult {
        COMPUTATIONS.with(|count| count.set(count.get() + 1));
        section_performances_of(
            conn,
            section_id,
            sport_type_filter,
            super::laps::Rows::Included,
        )
    }

    /// The counted passes of a section that have no lap time, as partial laps.
    pub(crate) fn untimed_section_passes(
        conn: &Connection,
        section_id: &str,
        sport_type_filter: Option<&str>,
    ) -> Vec<crate::SectionPerformanceRecord> {
        use super::laps;
        let Some(distance) = laps::section_distance(conn, section_id) else {
            return Vec::new();
        };
        laps::untimed(
            distance,
            laps::portions(conn, section_id, sport_type_filter, laps::Rows::Included),
            |id| laps::activity_meta(conn, id),
        )
    }

    /// The traversals `rows` names, read from SQLite alone: the pooled twin of
    /// [`PersistentEngine::section_performances_of`].
    pub(crate) fn section_performances_of(
        conn: &Connection,
        section_id: &str,
        sport_type_filter: Option<&str>,
        rows: super::laps::Rows,
    ) -> SectionPerformanceResult {
        use super::laps;
        let Some(distance) = laps::section_distance(conn, section_id) else {
            return laps::empty();
        };
        let mut portions = laps::portions(conn, section_id, sport_type_filter, rows);
        laps::fill_climb_rates(conn, section_id, &mut portions);
        laps::performances(distance, portions, |id| laps::activity_meta(conn, id))
    }
}

/// The activities with missing or track-misaligned time streams for section
/// laps. Committed rows only, so a pooled connection answers it with no engine
/// lock.
///
/// A ride no connected intervals.icu holder names is left out: upstream has
/// no stream to send for it, so asking would only hold a waiter until its
/// deadline on every pass. That is `ride_sources::named_upstream_exists_sql`.
pub(crate) fn activities_needing_time_streams(conn: &rusqlite::Connection) -> Vec<String> {
    match conn.prepare(concat!(
        "SELECT DISTINCT sa.activity_id
         FROM section_activities sa
         LEFT JOIN time_streams ts ON sa.activity_id = ts.activity_id
         LEFT JOIN gps_tracks g ON g.activity_id = sa.activity_id
         WHERE sa.excluded = 0
           AND ((sa.lap_time IS NULL AND ts.activity_id IS NULL)
                OR (ts.point_count > 0 AND ts.point_count != g.point_count))
           AND ",
        crate::persistence::ride_sources::named_upstream_exists_sql!("sa.activity_id")
    )) {
        Ok(mut stmt) => stmt
            .query_map([], |row| row.get(0))
            .ok()
            .map(|rows| rows.filter_map(|r| r.ok()).collect())
            .unwrap_or_default(),
        Err(_) => vec![],
    }
}

impl PersistentEngine {
    /// Set time streams for activities from flat buffer.
    /// Time streams are cumulative seconds at each GPS point, used for section performance calculations.
    /// Persists to SQLite for offline access.
    pub fn set_time_streams_flat(
        &mut self,
        activity_ids: &[String],
        all_times: &[u32],
        offsets: &[u32],
    ) -> Vec<String> {
        let persisted = self.store_time_streams_flat(activity_ids, all_times, offsets);
        // Backfill NULL lap_time/lap_pace rows that newly-arrived streams can now resolve.
        // Without this, the in-DB junction stays NULL until the next engine init / load_sections call.
        // Every stream stored marks its activity owed, so the laps it can time
        // are found by the marks rather than by reading every untimed lap.
        self.time_owed_laps(false);
        persisted
    }

    /// `set_time_streams_flat` without the backfill, for a caller that runs
    /// one for the whole batch.
    ///
    /// The ingest path stores a stream per activity inside the write-lock
    /// hold and attaches the activity immediately after, which fills
    /// `lap_time` at insert. The backfill's scan of `section_activities` is
    /// whole-table, so a 490-activity sync ran 490 of them under the lock and
    /// every one found nothing. The caller owes one
    /// `backfill_section_performance_cache` after the batch, which is what
    /// `attach_finalize` now runs.
    ///
    /// Returns the ids whose stream reached SQLite. A stream skipped for its
    /// length, or whose insert failed, is absent, so a caller announcing the
    /// write names only what a relaunch will still find.
    pub fn store_time_streams_flat(
        &mut self,
        activity_ids: &[String],
        all_times: &[u32],
        offsets: &[u32],
    ) -> Vec<String> {
        let mut persisted: Vec<String> = Vec::new();
        let track_point_counts = self.track_point_counts(activity_ids);
        // Activities whose stream actually moved. The section evidence cache
        // holds each cluster's last cut and the lift veto reads the stream
        // when it has one, so a stream that lands after the cut has to take
        // that cut with it. Nothing else does: the points did not change, so
        // no cluster is marked dirty and the fold would reuse the cut verbatim.
        //
        // Eviction and not a bare `invalidate_evidence_cache`. Dropping the
        // cache alone leaves every id in `processed_activities`, and a detect
        // with no new ids and no dirty cluster short-circuits and re-emits the
        // last batch, so the cut the veto made blind would stand anyway.
        //
        // Compared rather than assumed, because this is an exported call the
        // sync reaches for whenever a screen wants lap times, and evicting on
        // every write would cold-rebatch the pool on a routine sync. It costs
        // nothing in the ingest path either way: streams are fetched in the
        // same pass that added the activities, before any detect has marked
        // them processed.
        let mut moved: Vec<String> = Vec::new();
        for (i, activity_id) in activity_ids.iter().enumerate() {
            let start = offsets[i] as usize;
            let end = offsets
                .get(i + 1)
                .map(|&o| o as usize)
                .unwrap_or(all_times.len());
            let times = all_times[start..end].to_vec();

            if let Some(&point_count) = track_point_counts.get(activity_id)
                && !times.is_empty()
                && times.len() != point_count
            {
                log::warn!(
                    "veloqrs: [PersistentEngine] Skipping time stream for activity {activity_id}: stream length {}, track length {point_count}",
                    times.len()
                );
                continue;
            }

            let stream_moved =
                self.load_time_stream(activity_id).as_deref() != Some(times.as_slice());
            if stream_moved {
                moved.push(activity_id.clone());
            }

            // Persist to SQLite for offline access. A stream that moved
            // measures the activity's climb bests again in the same write.
            let stored = if stream_moved {
                crate::persistence::climb_bests::in_connection_write_txn(&self.db, |conn| {
                    self.store_time_stream(activity_id, &times)?;
                    crate::persistence::climb_bests::refresh(conn, activity_id)
                })
            } else {
                self.store_time_stream(activity_id, &times)
            };
            match stored {
                Ok(()) => persisted.push(activity_id.clone()),
                Err(e) => log::warn!(
                    "veloqrs: [PersistentEngine] Time stream for activity {activity_id} was not persisted: {e}"
                ),
            }

            // Also keep in memory for fast access
            self.time_streams.put(activity_id.clone(), times);
        }
        log::debug!(
            "veloqrs: [PersistentEngine] Set time streams for {} activities ({} persisted to SQLite)",
            activity_ids.len(),
            persisted.len()
        );
        self.evict_processed_activity_ids(&moved);
        self.invalidate_perf_cache();
        // A stream that moved takes its activity's lap times with it. The
        // backfill below only fills `NULL`, so without this the values the old
        // stream produced would stand. That is the whole point of refetching a
        // stream whose length disagrees with its track: the wrong lap times
        // must not survive the replacement.
        self.clear_lap_times_for(&moved);
        persisted
    }

    /// Empty the lap columns for these activities, so the backfill recomputes
    /// them from whatever stream now stands.
    ///
    /// An excluded traversal is timed like any other, so it is cleared too.
    pub(crate) fn clear_lap_times_for(&self, activity_ids: &[String]) {
        if activity_ids.is_empty() {
            return;
        }
        let placeholders = question_marks(activity_ids.len());
        let sql = format!(
            "UPDATE section_activities
             SET lap_time = NULL, lap_pace = NULL, projected_m = NULL, time_empty = 0
             WHERE activity_id IN ({placeholders})"
        );
        let _ = self
            .db
            .execute(&sql, rusqlite::params_from_iter(activity_ids.iter()));
    }

    /// Get activity IDs with missing or track-misaligned time streams for section laps.
    /// Used to trigger time stream fetching for existing activities after upgrade.
    pub fn get_activities_needing_time_streams(&self) -> Vec<String> {
        activities_needing_time_streams(&self.db)
    }

    /// Backfill NULL lap_time/lap_pace in section_activities from the time
    /// streams the device holds. Returns how many portions were examined.
    ///
    /// Only a portion whose activity already has a stream is examined. A
    /// portion without one cannot be resolved by this pass however often it
    /// runs, and every launch calls this through `load_sections`, so the join
    /// is what keeps a library's unstreamed portions from being reread for
    /// the life of the install. `set_time_streams_flat` calls it again when a
    /// stream lands, which is when the answer for those portions changes.
    pub fn backfill_section_performance_cache(&self) -> usize {
        self.time_untimed_laps(None, false)
    }

    /// Time the laps with no time yet: every section's, or only `section_id`'s.
    /// The scoped form is what an edit of one section runs before its badges
    /// are read.
    ///
    /// `inside_transaction` is for a caller that has a transaction open on this
    /// connection and owns its commit: the writes join it.
    pub(crate) fn time_untimed_laps(
        &self,
        section_id: Option<&str>,
        inside_transaction: bool,
    ) -> usize {
        self.time_laps_in(section_id, false, inside_transaction)
    }

    /// Time the laps with no time yet of the activities the lap backfill owes
    /// a look. A lap is written untimed and a stream stored, each marking its
    /// activity owed, so a catalogue write that times what it just wrote
    /// reads those activities and not every lap still waiting for a stream.
    pub(crate) fn time_owed_laps(&self, inside_transaction: bool) -> usize {
        self.time_laps_in(None, true, inside_transaction)
    }

    fn time_laps_in(
        &self,
        section_id: Option<&str>,
        owed_only: bool,
        inside_transaction: bool,
    ) -> usize {
        // The section is named in its own form of the statement: an
        // `?1 IS NULL OR` guard keeps the planner off the section's index, and
        // one section's laps then cost a read of every section's.
        let scope = if section_id.is_some() {
            "AND sa.section_id = ?1"
        } else {
            ""
        };
        let owed = if owed_only {
            "AND sa.activity_id IN (SELECT activity_id FROM lap_backfill_owed)"
        } else {
            ""
        };
        let null_portions: Vec<(String, String, String, u32, u32, f64)> =
            match self.db.prepare(&format!(
                "SELECT sa.section_id, sa.activity_id, sa.direction, sa.start_index, sa.end_index,
                        sa.distance_meters
                 FROM section_activities sa
                 JOIN time_streams ts ON ts.activity_id = sa.activity_id
                 WHERE sa.lap_time IS NULL AND sa.time_empty = 0 {scope} {owed}
                 ORDER BY sa.activity_id"
            )) {
                Ok(mut stmt) => stmt
                    .query_map(rusqlite::params_from_iter(section_id), |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                            row.get(5)?,
                        ))
                    })
                    .ok()
                    .map(|rows| rows.filter_map(|r| r.ok()).collect())
                    .unwrap_or_default(),
                Err(_) => return 0,
            };

        if null_portions.is_empty() {
            return 0;
        }

        log::info!(
            "veloqrs: [Backfill] Found {} section_activities with NULL lap_time, attempting backfill",
            null_portions.len()
        );

        // Load time streams from DB for activities that need backfill
        let activity_ids: std::collections::HashSet<String> = null_portions
            .iter()
            .map(|(_, aid, _, _, _, _)| aid.clone())
            .collect();

        let mut db_time_streams: HashMap<String, Vec<u32>> = HashMap::new();
        let mut uncached: Vec<&str> = Vec::new();
        for activity_id in &activity_ids {
            match self.time_streams.peek(activity_id) {
                Some(ts) => {
                    db_time_streams.insert(activity_id.clone(), ts.clone());
                }
                None => uncached.push(activity_id.as_str()),
            }
        }
        db_time_streams.extend(
            super::super::sections::track_pool::load_time_streams_chunked(&self.db, &uncached),
        );

        // One commit for the pass, not one per lap.
        let tx = if inside_transaction {
            None
        } else {
            match crate::persistence::WriteTxn::begin(&self.db) {
                Ok(tx) => Some(tx),
                Err(_) => return 0,
            }
        };
        let mut populated = 0u32;
        let mut timer = crate::persistence::sections::lap_timing::PassTimer::new(
            self,
            null_portions.iter().map(|p| p.0.as_str()),
        );
        for (section_id, activity_id, direction, start_idx, end_idx, distance) in &null_portions {
            let times = db_time_streams.get(activity_id).map(|v| v.as_slice());
            let timed = timer.time(
                times,
                section_id,
                activity_id,
                &crate::persistence::sections::lap_timing::PassSpan {
                    direction,
                    start_index: *start_idx,
                    end_index: *end_idx,
                    distance_meters: *distance,
                },
            );
            if let (Some(lap_time), Some(lap_pace)) = (timed.time, timed.pace) {
                if let Ok(mut stmt) = self.db.prepare_cached(
                    "UPDATE section_activities SET lap_time = ?, lap_pace = ?, projected_m = ?
                     WHERE section_id = ? AND activity_id = ? AND start_index = ?",
                ) {
                    let _ = stmt.execute(params![
                        lap_time,
                        lap_pace,
                        timed.projected_m,
                        section_id,
                        activity_id,
                        start_idx
                    ]);
                }
                populated += 1;
            } else if times.is_some() {
                // The stored stream was read and cannot time this traversal.
                // It is not read again until a new stream is stored.
                if let Ok(mut stmt) = self.db.prepare_cached(
                    "UPDATE section_activities SET time_empty = 1
                     WHERE section_id = ? AND activity_id = ? AND start_index = ?",
                ) {
                    let _ = stmt.execute(params![section_id, activity_id, start_idx]);
                }
            }
        }
        if let Some(tx) = tx
            && tx.commit().is_err()
        {
            return 0;
        }

        if populated > 0 {
            log::info!(
                "veloqrs: [Backfill] Populated {}/{} NULL lap_time entries",
                populated,
                null_portions.len()
            );
        }
        null_portions.len()
    }

    /// Fill `section_activities.coverage` for rows that have never been
    /// measured.
    ///
    /// Coverage is the share of the section a traversal spans, taken as the
    /// distance along the section line between the nearest points to the lap's
    /// first and last fixes. It is the record rule's test, and it is measured
    /// here rather than at the apply because the apply already holds the write
    /// lock for the whole catalogue.
    ///
    /// Only a portion whose activity has a stored track is examined, so a
    /// library's trackless portions are not reread for the life of the install.
    /// A portion whose line and track are both read and still yield no
    /// coverage (a single fix, or indices past the track) is marked
    /// `coverage_empty` and leaves the set; rewriting its indices or storing a
    /// new track for the activity clears the mark. Returns the number of rows
    /// it looked at.
    pub fn backfill_section_coverage(&mut self) -> usize {
        let unmeasured: Vec<(String, String, u32, u32, f64, Option<f64>)> = match self.db.prepare(
            "SELECT sa.section_id, sa.activity_id, sa.start_index, sa.end_index,
                    sa.distance_meters, s.distance_meters
             FROM section_activities sa
             JOIN sections s ON s.id = sa.section_id
             JOIN gps_tracks g ON g.activity_id = sa.activity_id
             WHERE sa.coverage IS NULL AND sa.coverage_empty = 0 AND sa.excluded = 0",
        ) {
            Ok(mut stmt) => stmt
                .query_map([], |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                })
                .ok()
                .map(|rows| rows.filter_map(|r| r.ok()).collect())
                .unwrap_or_default(),
            Err(_) => return 0,
        };

        if unmeasured.is_empty() {
            return 0;
        }

        // Read the lines from the table rather than the in-memory catalogue: the
        // backfill runs before the catalogue is loaded on a cold open. Each line
        // takes its distances along it once, for every portion measured on it.
        let mut lines: HashMap<String, CoverageLine> = HashMap::new();
        for (section_id, _, _, _, _, _) in &unmeasured {
            if lines.contains_key(section_id) {
                continue;
            }
            if let Ok(line) =
                crate::persistence::sections::geometry::stored_line(&self.db, section_id)
                && line.len() >= 2
            {
                lines.insert(section_id.clone(), CoverageLine::new(line));
            }
        }

        // Tracks are decoded a chunk of activities at a time and dropped once the
        // chunk is measured, so at most one chunk's tracks are held at once. What
        // outlives a chunk is the measured value of each row, written below.
        let mut rows_by_activity: HashMap<String, Vec<usize>> = HashMap::new();
        for (index, (_, activity_id, _, _, _, _)) in unmeasured.iter().enumerate() {
            rows_by_activity
                .entry(activity_id.clone())
                .or_default()
                .push(index);
        }
        let mut activity_ids: Vec<String> = rows_by_activity.keys().cloned().collect();
        activity_ids.sort();

        let mut portions: Vec<MeasuredRow<'_>> = Vec::with_capacity(unmeasured.len());
        for chunk in activity_ids.chunks(COVERAGE_CHUNK_ACTIVITIES) {
            let tracks: HashMap<String, Vec<crate::GpsPoint>> = self
                .tracks_batch(chunk)
                .into_iter()
                .filter_map(|(id, read)| match read {
                    crate::persistence::codec::TrackRead::Present(points) => Some((id, points)),
                    _ => None,
                })
                .collect();
            for activity_id in chunk {
                let Some(track) = tracks.get(activity_id) else {
                    continue;
                };
                for &index in &rows_by_activity[activity_id] {
                    let (section_id, _, start_index, end_index, distance, section_distance) =
                        &unmeasured[index];
                    let Some(line) = lines.get(section_id) else {
                        continue;
                    };
                    portions.push(MeasuredRow {
                        section_id: section_id.as_str(),
                        activity_id: activity_id.as_str(),
                        start_index: *start_index,
                        distance: *distance,
                        section_distance: *section_distance,
                        coverage: line.coverage(track, *start_index, *end_index),
                    });
                }
            }
        }

        let Ok(tx) = crate::persistence::WriteTxn::begin(&self.db) else {
            return 0;
        };
        // The coverage updates would each recount their section's summary, so
        // the triggers are suspended and the changed sections recounted once.
        if schema_info::set(
            &tx,
            crate::persistence::schema::SECTION_SUMMARY_BULK_KEY,
            "1",
        )
        .is_err()
        {
            return 0;
        }
        let mut measured = 0u32;
        let mut changed_sections: HashSet<&str> = HashSet::new();
        let mut indicator_sections: HashSet<&str> = HashSet::new();
        for row in &portions {
            let Some(coverage) = row.coverage else {
                let _ = tx
                    .prepare_cached(
                        "UPDATE section_activities SET coverage_empty = 1
                         WHERE section_id = ? AND activity_id = ? AND start_index = ?",
                    )
                    .and_then(|mut stmt| {
                        stmt.execute(params![row.section_id, row.activity_id, row.start_index])
                    });
                continue;
            };
            if tx
                .prepare_cached(
                    "UPDATE section_activities SET coverage = ?
                     WHERE section_id = ? AND activity_id = ? AND start_index = ?",
                )
                .and_then(|mut stmt| {
                    stmt.execute(params![
                        coverage,
                        row.section_id,
                        row.activity_id,
                        row.start_index
                    ])
                })
                .is_ok()
            {
                measured += 1;
                changed_sections.insert(row.section_id);
                let section_distance = row.section_distance.unwrap_or(0.0);
                let old_eligible = crate::persistence::records::covers_enough_for_record(
                    None,
                    row.distance,
                    section_distance,
                );
                let new_eligible = crate::persistence::records::covers_enough_for_record(
                    Some(coverage),
                    row.distance,
                    section_distance,
                );
                if old_eligible != new_eligible {
                    indicator_sections.insert(row.section_id);
                }
            }
        }
        // Coverage moves only the visit count: the other summaries count
        // included rows whether or not they are measured.
        let count = crate::persistence::schema::visit_count_sql("sections.id");
        let recount = format!(
            "UPDATE sections SET visit_count = ({count}) WHERE id = ? AND visit_count IS NOT ({count})"
        );
        for section_id in &changed_sections {
            if tx.execute(&recount, params![section_id]).is_err() {
                return 0;
            }
        }
        if schema_info::delete(&tx, crate::persistence::schema::SECTION_SUMMARY_BULK_KEY).is_err()
            || tx.commit().is_err()
        {
            return 0;
        }

        if !changed_sections.is_empty() {
            self.invalidate_perf_cache();
            crate::persistence::read_cache::clear();
            for section_id in &changed_sections {
                self.invalidate_section_cache(section_id);
            }
            for section_id in &indicator_sections {
                if let Err(error) = self.recompute_indicators_for_section(section_id) {
                    log::warn!(
                        "veloqrs: [Backfill] Could not recompute indicators for {}: {}",
                        section_id,
                        error
                    );
                }
            }
        }

        if measured > 0 {
            log::info!(
                "veloqrs: [Backfill] Measured coverage on {}/{} portions",
                measured,
                unmeasured.len()
            );
        }
        unmeasured.len()
    }

    /// Get section performances with accurate time calculations.
    /// Uses time streams to calculate actual traversal times.
    /// Auto-loads time streams from SQLite if not in memory.
    pub fn get_section_performances(&mut self, section_id: &str) -> SectionPerformanceResult {
        self.get_section_performances_filtered(section_id, None)
    }

    /// Get section performances filtered by sport type.
    /// When `sport_type_filter` is None, returns all activities.
    /// When set, only returns activities matching that sport type.
    ///
    /// The arithmetic is [`laps::performances`], shared with the pooled reader,
    /// so this side is the caches: the result LRU, the metrics the memory tier
    /// already holds, and the time streams it loads once and keeps.
    pub fn get_section_performances_filtered(
        &mut self,
        section_id: &str,
        sport_type_filter: Option<&str>,
    ) -> SectionPerformanceResult {
        let start = std::time::Instant::now();

        let cache_key = match sport_type_filter {
            Some(st) => format!("{}:{}", section_id, st),
            None => section_id.to_string(),
        };
        if let Some(cached) = self.perf_cache.get(&cache_key) {
            let cached = cached.clone();
            log::trace!(
                "[PERF] get_section_performances({}) -> cached in {:?}",
                cache_key,
                start.elapsed()
            );
            return cached;
        }
        self.note_performance_computation();

        let result =
            self.section_performances_of(section_id, sport_type_filter, laps::Rows::Included);

        log::trace!(
            "[PERF] get_section_performances({}) -> {} records in {:?}",
            section_id,
            result.records.len(),
            start.elapsed()
        );

        // Cache for reuse by buckets/calendar (includes sport type filter in key)
        self.perf_cache.put(cache_key, result.clone());

        result
    }

    /// The traversals `rows` names, built by [`laps::performances`] over the
    /// engine's caches: the metrics the memory tier holds, with SQLite behind
    /// it for an activity outside the synced window, and the time streams it
    /// loads once and keeps. No result cache: the caller decides what to keep.
    pub(crate) fn section_performances_of(
        &mut self,
        section_id: &str,
        sport_type_filter: Option<&str>,
        rows: laps::Rows,
    ) -> SectionPerformanceResult {
        // The section is in memory for a detected one and in SQLite for a
        // custom one, and only its canonical distance is wanted here: that is
        // what decides whether a lap covered enough of it to be a record.
        let section_distance = match self.sections.iter().find(|s| s.id == section_id) {
            Some(s) => Some(s.distance_meters),
            None => self
                .get_section_by_id(section_id)
                .map(|s| s.distance_meters),
        };
        let Some(section_distance) = section_distance else {
            log::debug!("Section not found: {}", section_id);
            return laps::empty();
        };

        let mut portions = laps::portions(&self.db, section_id, sport_type_filter, rows);
        laps::fill_climb_rates(&self.db, section_id, &mut portions);

        laps::performances(section_distance, portions, |id| {
            self.activity_metrics
                .get(id)
                .map(|m| (m.name.clone(), m.date))
                // An activity outside the synced window still has section
                // rows, and its name and date are in SQLite.
                .or_else(|| laps::activity_meta(&self.db, id))
        })
    }

    /// Get route performances for all activities in a group.
    /// Uses stored activity_matches for match percentages instead of hardcoding 100%.
    pub fn get_route_performances(
        &self,
        route_group_id: &str,
        current_activity_id: Option<&str>,
        sport_type_filter: Option<&str>,
    ) -> RoutePerformanceResult {
        route_performance_page_of(
            &self.db,
            route_group_id,
            current_activity_id,
            sport_type_filter,
        )
    }
}

/// What the route page reads: [`route_performances_of`] with the trend curves
/// and histograms of its attempts, which the readers of a route's standings
/// alone do not pay for.
pub(crate) fn route_performance_page_of(
    conn: &rusqlite::Connection,
    route_group_id: &str,
    current_activity_id: Option<&str>,
    sport_type_filter: Option<&str>,
) -> RoutePerformanceResult {
    let mut result =
        route_performances_of(conn, route_group_id, current_activity_id, sport_type_filter);
    result.trend_curves = crate::stats::trend_curve::route_trend_curves(&result.performances);
    result.histograms =
        crate::persistence::sections::attempt_histogram::route_histograms(&result.performances);
    result
}

/// A route's attempts as the saved grouping, match rows and metrics hold them.
///
/// Every read is committed rows, so a pooled connection answers it with no
/// engine lock, and the engine answers it over its own connection by the
/// same rule. A group the grouping does not hold answers with nothing.
pub(crate) fn route_performances_of(
    conn: &rusqlite::Connection,
    route_group_id: &str,
    current_activity_id: Option<&str>,
    sport_type_filter: Option<&str>,
) -> RoutePerformanceResult {
    use crate::persistence::activities::pooled as activities;
    use crate::persistence::routes::pooled as routes;

    let Some(group) = routes::group_by_id(conn, route_group_id) else {
        log::debug!(
            "veloqrs: route performances: group {} not found",
            route_group_id
        );
        // Nothing, not zeroes a caller would read as a route nobody has ridden.
        return Default::default();
    };
    let mut member_ids = group.activity_ids.clone();
    member_ids.extend(current_activity_id.map(str::to_string));
    let metrics = activities::metrics_for_ids(conn, &member_ids);
    route_performances(
        &group.activity_ids,
        Some(&routes::match_info(conn, route_group_id)),
        &routes::excluded_route_activity_ids(conn, route_group_id),
        |id| metrics.get(id).cloned(),
        current_activity_id,
        sport_type_filter,
    )
}

/// The attempts the athlete took out of a route, oldest first and ranked
/// against nothing, over a membership and metrics already loaded the way
/// [`route_performances`] takes them.
pub(crate) fn excluded_route_performances<F>(
    activity_ids: &[String],
    match_info: &[crate::ActivityMatchInfo],
    excluded_ids: &[String],
    metrics_of: F,
    sport_type_filter: Option<&str>,
) -> RoutePerformanceResult
where
    F: Fn(&str) -> Option<ActivityMetrics>,
{
    let mut performances: Vec<RoutePerformance> = Vec::new();
    let mut metrics_list: Vec<ActivityMetrics> = Vec::new();

    for id in activity_ids {
        if !excluded_ids.contains(id) {
            continue;
        }
        let Some(metrics) = metrics_of(id) else {
            continue;
        };
        if let Some(filter) = sport_type_filter
            && metrics.sport_type != filter
        {
            continue;
        }

        let speed = if metrics.moving_time > 0 {
            metrics.distance / metrics.moving_time as f64
        } else {
            0.0
        };
        let match_data = match_info.iter().find(|m| m.activity_id == *id);
        performances.push(RoutePerformance {
            activity_id: id.clone(),
            name: metrics.name.clone(),
            date: crate::WholeNumber(metrics.date),
            speed,
            duration: metrics.moving_time,
            moving_time: metrics.moving_time,
            distance: metrics.distance,
            elevation_gain: metrics.elevation_gain,
            avg_hr: metrics.avg_hr,
            avg_power: metrics.avg_power,
            is_current: false,
            direction: match_data
                .map(|m| m.direction)
                .unwrap_or(Direction::Same)
                .to_string(),
            match_percentage: match_data.map(|m| m.match_percentage),
            outside_distance_band: false,
            is_record: false,
        });
        metrics_list.push(metrics);
    }

    performances.sort_by_key(|p| p.date);
    let (attempt_count, _) = attempt_standing(&performances, None);

    RoutePerformanceResult {
        performances,
        activity_metrics: metrics_list.into_iter().map(Into::into).collect(),
        attempt_count,
        ..Default::default()
    }
}

/// A route's attempts in a section's shape, so the section's arithmetic
/// answers the route screen too: each attempt is one lap over the whole
/// activity, timed on the moving time the route ranks on.
///
/// The route's own verdicts travel on the lap: the distance band, decided by
/// [`route_performances`] over the included attempts, and the match. An
/// attempt with no moving time or no distance has nothing to rank and is left
/// out, and every lap covers the route, so the band alone decides what counts.
pub(crate) fn route_attempts(
    attempts: &RoutePerformanceResult,
    route_distance: f64,
    rows: laps::Rows,
) -> SectionPerformanceResult {
    let portions = attempts
        .performances
        .iter()
        .filter(|p| p.moving_time > 0 && p.distance > 0.0)
        .map(|p| laps::Portion {
            activity_id: p.activity_id.clone(),
            direction: p.direction.clone(),
            start_index: 0,
            end_index: 0,
            distance_meters: p.distance,
            lap_time: Some(f64::from(p.moving_time)),
            lap_pace: Some(p.speed),
            avg_hr: p.avg_hr.map(f64::from),
            avg_power: p.avg_power.map(f64::from),
            coverage: Some(1.0),
            projected_m: None,
            excluded: rows == laps::Rows::Excluded,
            climb_rate: None,
            outside_distance_band: p.outside_distance_band,
            match_percentage: p.match_percentage,
        })
        .collect();
    let meta: HashMap<&str, (String, i64)> = attempts
        .performances
        .iter()
        .map(|p| (p.activity_id.as_str(), (p.name.clone(), p.date.0)))
        .collect();
    laps::performances(route_distance, portions, |id| meta.get(id).cloned())
}

/// Where `point` falls along `line`, as a fraction of the line's length.
fn progress_along(line: &[crate::GpsPoint], cumulative: &[f64], point: &crate::GpsPoint) -> f64 {
    let mut best = (f64::INFINITY, 0.0);
    for (i, p) in line.iter().enumerate() {
        let d = crate::persistence::haversine_distance_meters(
            p.latitude,
            p.longitude,
            point.latitude,
            point.longitude,
        );
        if d < best.0 {
            best = (d, cumulative[i]);
        }
    }
    let total = cumulative.last().copied().unwrap_or(0.0);
    if total <= 0.0 { 0.0 } else { best.1 / total }
}

/// Activities whose tracks are decoded together by the coverage backfill, which
/// bounds the decoded tracks held at once.
const COVERAGE_CHUNK_ACTIVITIES: usize = 150;

/// A section line with the distances along it, taken once for every portion
/// measured against the section.
struct CoverageLine {
    points: Vec<crate::GpsPoint>,
    cumulative: Vec<f64>,
    closed: bool,
}

impl CoverageLine {
    /// The line `points` describes. A line of fewer than two fixes describes no
    /// distance, so it yields no coverage.
    fn new(points: Vec<crate::GpsPoint>) -> Self {
        if points.len() < 2 {
            return Self {
                points,
                cumulative: Vec::new(),
                closed: false,
            };
        }
        let cumulative = tracematch::matching::cumulative_distances(&points);
        let (first, last) = (points[0], points[points.len() - 1]);
        let closed = crate::persistence::haversine_distance_meters(
            first.latitude,
            first.longitude,
            last.latitude,
            last.longitude,
        ) <= tracematch::sections::GROUND_TOL_M;
        Self {
            points,
            cumulative,
            closed,
        }
    }

    /// The share of the line a traversal spans, or `None` when the indices or
    /// the line cannot describe one. `end_index` is the half-open end every
    /// writer of `section_activities` stores.
    fn coverage(&self, track: &[crate::GpsPoint], start_index: u32, end_index: u32) -> Option<f64> {
        if self.points.len() < 2 || end_index == 0 {
            return None;
        }
        let start = start_index as usize;
        let end = (end_index as usize).min(track.len());
        if end < start + 2 {
            return None;
        }
        let run = self.cumulative.last().copied().unwrap_or(0.0);
        if run <= 0.0 {
            return None;
        }
        if self.closed {
            return Some(closed_span(
                &self.points,
                &self.cumulative,
                &track[start..end],
            ));
        }
        let first = progress_along(&self.points, &self.cumulative, &track[start]);
        let last = progress_along(&self.points, &self.cumulative, &track[end - 1]);
        Some((last - first).abs().clamp(0.0, 1.0))
    }
}

/// One measured row of the coverage backfill, carrying what its write and its
/// record-rule check need. `coverage` is `None` when the portion yields none.
struct MeasuredRow<'a> {
    section_id: &'a str,
    activity_id: &'a str,
    start_index: u32,
    distance: f64,
    section_distance: Option<f64>,
    coverage: Option<f64>,
}

/// The most fixes `closed_span` places along a traversal. Consecutive samples
/// must lie less than half the line apart for a wrap to be told from a step
/// back, which this many samples keeps for any traversal of up to 60 laps.
const CLOSED_SPAN_SAMPLES: usize = 128;

/// The share of a closed `line` that `fixes` ride round, direction ignored.
/// The line's first and last vertex are one place, so progress is unwrapped:
/// a step of more than half the line is the closing join crossed, not a jump.
/// The net unwrapped progress is the ground covered, so a whole lap reads 1.0
/// wherever it starts and whichever side of the join its ends snap to, and
/// GPS jitter that steps forward and back cancels.
fn closed_span(line: &[crate::GpsPoint], cumulative: &[f64], fixes: &[crate::GpsPoint]) -> f64 {
    let samples = fixes.len().min(CLOSED_SPAN_SAMPLES);
    let mut previous: Option<f64> = None;
    let mut net = 0.0;
    for k in 0..samples {
        let at = k * (fixes.len() - 1) / (samples - 1).max(1);
        let here = progress_along(line, cumulative, &fixes[at]);
        if let Some(before) = previous {
            let mut step = here - before;
            if step > 0.5 {
                step -= 1.0;
            } else if step < -0.5 {
                step += 1.0;
            }
            net += step;
        }
        previous = Some(here);
    }
    net.abs().clamp(0.0, 1.0)
}

/// Whether an attempt is ranked against the current activity: timed, over
/// ground, inside the route's distance band, not a partial overlap, and in the
/// current activity's direction when it has one.
pub(crate) fn is_comparable_attempt(
    attempt: &RoutePerformance,
    current_direction: Option<&str>,
) -> bool {
    attempt.direction != "partial"
        && (current_direction.is_none() || Some(attempt.direction.as_str()) == current_direction)
        && attempt.moving_time > 0
        && attempt.distance > 0.0
        && !attempt.outside_distance_band
}

/// How far the current activity sits behind the best comparable attempt in its
/// own direction, in seconds. None when it is not itself a comparable attempt
/// (untimed, partial, or outside the distance band) or no best exists. The one
/// reading of the gap that follows from the rank and the best this result holds.
pub(crate) fn current_gap_seconds(result: &RoutePerformanceResult) -> Option<i32> {
    let current = result.performances.iter().find(|p| p.is_current)?;
    if !is_comparable_attempt(current, Some(current.direction.as_str())) {
        return None;
    }
    let best = result.current_direction_best.as_ref()?;
    Some(current.moving_time as i32 - best.moving_time as i32)
}

/// The route performance result, from a group's membership and its members'
/// metrics, whichever side loaded them.
///
/// The engine hands it its in-memory tier and a pooled reader hands it rows
/// read from `route_groups`, `activity_matches` and `activity_metrics`, so the
/// arithmetic lives here once rather than twice.
pub(crate) fn route_performances<F>(
    activity_ids: &[String],
    match_info: Option<&[crate::ActivityMatchInfo]>,
    excluded_ids: &[String],
    metrics_of: F,
    current_activity_id: Option<&str>,
    sport_type_filter: Option<&str>,
) -> RoutePerformanceResult
where
    F: Fn(&str) -> Option<ActivityMetrics>,
{
    let current_sport = current_activity_id
        .and_then(&metrics_of)
        .map(|metrics| metrics.sport_type);
    let selected_sport = sport_type_filter.or(current_sport.as_deref());

    // Build performances from metrics + collect metrics for inline return
    let mut performances: Vec<RoutePerformance> = Vec::new();
    let mut metrics_list: Vec<ActivityMetrics> = Vec::new();

    for id in activity_ids {
        // Skip excluded activities
        if excluded_ids.contains(id) {
            continue;
        }
        if let Some(metrics) = metrics_of(id) {
            // Filter by sport type if specified
            if let Some(filter) = selected_sport
                && metrics.sport_type != filter
            {
                continue;
            }

            let speed = if metrics.moving_time > 0 {
                metrics.distance / metrics.moving_time as f64
            } else {
                0.0
            };

            // Look up match info for this activity (optional - may not exist for old data)
            let match_data =
                match_info.and_then(|matches| matches.iter().find(|m| m.activity_id == *id));
            let match_percentage = match_data.map(|m| m.match_percentage);
            let direction = match_data.map(|m| m.direction).unwrap_or(Direction::Same);

            performances.push(RoutePerformance {
                activity_id: id.clone(),
                name: metrics.name.clone(),
                date: crate::WholeNumber(metrics.date),
                speed,
                duration: metrics.moving_time,
                moving_time: metrics.moving_time,
                distance: metrics.distance,
                elevation_gain: metrics.elevation_gain,
                avg_hr: metrics.avg_hr,
                avg_power: metrics.avg_power,
                is_current: current_activity_id == Some(id.as_str()),
                direction: direction.to_string(),
                match_percentage,
                outside_distance_band: false,
                is_record: false,
            });

            // Collect metrics for inline return
            metrics_list.push(metrics);
        }
    }

    // An attempt counts toward the record only within the band around the
    // distance its sport and direction usually cover on this route.
    let mut buckets: HashMap<(&str, &str), Vec<usize>> = HashMap::new();
    for (index, (p, m)) in performances.iter().zip(&metrics_list).enumerate() {
        if p.moving_time > 0 && p.distance > 0.0 {
            buckets
                .entry((m.sport_type.as_str(), p.direction.as_str()))
                .or_default()
                .push(index);
        }
    }
    let mut outside = vec![false; performances.len()];
    let mut record = vec![false; performances.len()];
    for ((sport, direction), members) in &buckets {
        let distances: Vec<f64> = members.iter().map(|&i| performances[i].distance).collect();
        let counted = crate::persistence::records::counted_for_route_record(sport, &distances);
        for (&i, counts) in members.iter().zip(&counted) {
            outside[i] = !counts;
        }
        if *direction == "partial" {
            continue;
        }
        let counting: Vec<usize> = members
            .iter()
            .zip(&counted)
            .filter_map(|(&i, &counts)| counts.then_some(i))
            .collect();
        for &i in &counting {
            let rival = counting
                .iter()
                .filter(|&&other| other != i)
                .map(|&other| f64::from(performances[other].moving_time))
                .reduce(f64::min);
            record[i] = crate::persistence::records::is_personal_record(
                f64::from(performances[i].moving_time),
                rival,
            );
        }
    }
    for ((p, out), is_record) in performances.iter_mut().zip(outside).zip(record) {
        p.outside_distance_band = out;
        p.is_record = is_record;
    }

    // Sort by date (oldest first for charting)
    performances.sort_by_key(|p| p.date);

    // A best belongs to one sport. With none selected, a route whose timed
    // attempts all share one sport is read as that sport.
    let best_sport = selected_sport.or_else(|| {
        let mut timed_sports = metrics_list
            .iter()
            .filter(|m| m.moving_time > 0 && m.distance > 0.0)
            .map(|m| m.sport_type.as_str());
        let first = timed_sports.next()?;
        timed_sports.all(|sport| sport == first).then_some(first)
    });

    // Find best forward
    let best_forward = best_sport.and_then(|_| {
        performances
            .iter()
            .filter(|p| {
                p.direction == "same"
                    && p.moving_time > 0
                    && p.distance > 0.0
                    && !p.outside_distance_band
            })
            .min_by_key(|p| p.moving_time)
            .cloned()
    });

    // Find best reverse
    let best_reverse = best_sport.and_then(|_| {
        performances
            .iter()
            .filter(|p| {
                p.direction == "reverse"
                    && p.moving_time > 0
                    && p.distance > 0.0
                    && !p.outside_distance_band
            })
            .min_by_key(|p| p.moving_time)
            .cloned()
    });

    let best = best_sport.and(best_forward.clone().or_else(|| best_reverse.clone()));

    let current_direction = current_activity_id.and_then(|id| {
        performances
            .iter()
            .find(|p| p.activity_id == id)
            .map(|p| p.direction.as_str())
    });
    let current_direction_best = current_direction.and_then(|direction| {
        if direction == "reverse" {
            best_reverse.clone()
        } else {
            best_forward.clone()
        }
    });
    let comparable: Vec<RoutePerformance> = performances
        .iter()
        .filter(|p| is_comparable_attempt(p, current_direction))
        .cloned()
        .collect();

    // Rank counts attempts strictly faster, as the podium does, and one is first only when it strictly beats another attempt, so a tie for first shows second.
    let current_rank = current_activity_id.and_then(|current_id| {
        let current = comparable.iter().find(|p| p.activity_id == current_id)?;
        let rivals: Vec<f64> = comparable
            .iter()
            .filter(|p| p.activity_id != current_id)
            .map(|p| f64::from(p.moving_time))
            .collect();
        crate::persistence::records::tie_aware_rank(f64::from(current.moving_time), &rivals)
    });

    let forward_stats = best_sport.and_then(|_| route_direction_stats(&performances, "same"));
    let reverse_stats = best_sport.and_then(|_| route_direction_stats(&performances, "reverse"));

    let (attempt_count, percentile_rank) = attempt_standing(&comparable, current_activity_id);

    RoutePerformanceResult {
        performances,
        activity_metrics: metrics_list.into_iter().map(Into::into).collect(),
        best,
        best_forward,
        best_reverse,
        current_direction_best,
        forward_stats,
        reverse_stats,
        current_rank,
        attempt_count,
        percentile_rank,
        ..Default::default()
    }
}

fn route_direction_stats(
    performances: &[RoutePerformance],
    direction: &str,
) -> Option<DirectionStats> {
    let directed: Vec<_> = performances
        .iter()
        .filter(|p| p.direction == direction)
        .collect();
    if directed.is_empty() {
        return None;
    }
    let outside_band_count = directed.iter().filter(|p| p.outside_distance_band).count() as u32;
    let counted: Vec<_> = directed
        .into_iter()
        .filter(|p| p.moving_time > 0 && p.distance > 0.0 && !p.outside_distance_band)
        .collect();
    let laps: Vec<(f64, f64)> = counted
        .iter()
        .map(|p| (f64::from(p.moving_time), p.distance))
        .collect();
    let last_activity = counted.iter().map(|p| p.date).max();
    Some(direction_stats(
        &laps,
        last_activity.map(|n| n.0),
        outside_band_count,
    ))
}

#[cfg(test)]
#[path = "tests/performances_streams.rs"]
mod stream_tests;

#[cfg(test)]
#[path = "tests/section_average_pace.rs"]
mod section_average_pace;

#[cfg(test)]
#[path = "tests/section_record_time.rs"]
mod section_record_time;

#[cfg(test)]
#[path = "tests/route_record_band.rs"]
mod route_record_band;

#[cfg(test)]
#[path = "tests/route_insights.rs"]
mod route_insights;

#[cfg(test)]
mod tests {
    use rusqlite::params;

    fn ride(id: &str, day: i64, distance: f64, moving_time: u32) -> crate::ActivityMetrics {
        crate::ActivityMetrics {
            activity_id: id.into(),
            name: id.into(),
            date: 1_700_000_000 + day * 86_400,
            distance,
            moving_time,
            elapsed_time: moving_time,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            sport_type: "Ride".into(),
            training_load: None,
            ftp: None,
            power_zone_times: None,
            hr_zone_times: None,
        }
    }

    fn gap_for(current: &str, rides: &[crate::ActivityMetrics]) -> Option<i32> {
        let ids: Vec<String> = rides.iter().map(|m| m.activity_id.clone()).collect();
        let result = super::route_performances(
            &ids,
            None,
            &[],
            |id| rides.iter().find(|m| m.activity_id == id).cloned(),
            Some(current),
            None,
        );
        super::current_gap_seconds(&result)
    }

    /// Scenario: a route read states a gap to the best beside a rank.
    /// Expected behaviour: the gap is to the best comparable attempt in the
    /// same read, and an attempt outside the distance band has none.
    #[test]
    fn the_current_gap_is_to_the_best_attempt_the_rank_is_read_from() {
        let rides = [
            ride("a", 0, 40_000.0, 3_200),
            ride("b", 1, 40_000.0, 3_000),
            ride("c", 2, 40_000.0, 3_100),
            ride("short", 3, 10_000.0, 900),
        ];
        assert_eq!(gap_for("c", &rides), Some(100));
        assert_eq!(gap_for("b", &rides), Some(0));
        assert_eq!(gap_for("short", &rides), None, "outside the band");
        assert_eq!(gap_for("missing", &rides), None, "not on the route");
    }

    /// Scenario: the section detail screen's performance read is behind the
    /// engine write lock, and the pooled reader has to answer it from SQLite
    /// alone, with no memory tier and no LRU.
    ///
    /// Expected behaviour: the two paths agree, row for row, including the
    /// lap a NULL `lap_time` forces to be computed from the stored time
    /// stream, which the engine reads out of its LRU and the pool reads out
    /// of `time_streams`.
    #[test]
    fn pooled_section_performances_match_the_ones_a_lock_holder_gets() {
        let mut engine = engine_with_null_laps(1);
        seed_metrics(&mut engine, "a1");
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters, lap_time, lap_pace, coverage)
                 VALUES ('s0', 'a1', 'reverse', 2, 6, 400.0, 220.0, 1.82, 1.0)",
                [],
            )
            .unwrap();

        let through_the_lock = engine.get_section_performances_filtered("s0", None);
        let through_the_pool = super::pooled::section_performances(&engine.db, "s0", None);

        assert_same_performances(&through_the_pool, &through_the_lock);
        assert!(
            !through_the_lock.records.is_empty(),
            "the section has a traversal, so there is something to compare"
        );
    }

    /// A section nobody has ridden, and one that is not there at all, answer
    /// the same emptiness on both paths rather than a shape with zeroes in it.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn pooled_section_performances_are_empty_for_a_section_with_no_laps() {
        let mut engine = engine_with_null_laps(0);

        for id in ["s0", "missing"] {
            let through_the_lock = engine.get_section_performances_filtered(id, None);
            let through_the_pool = super::pooled::section_performances(&engine.db, id, None);
            assert!(through_the_lock.records.is_empty());
            assert_same_performances(&through_the_pool, &through_the_lock);
        }
    }

    /// The sport filter is part of the question, so a filter that excludes the
    /// only activity empties both answers.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn pooled_section_performances_honour_the_sport_filter() {
        let mut engine = engine_with_null_laps(1);
        seed_metrics(&mut engine, "a1");

        let ride = engine.get_section_performances_filtered("s0", Some("Ride"));
        let run = engine.get_section_performances_filtered("s0", Some("Run"));

        assert_same_performances(
            &super::pooled::section_performances(&engine.db, "s0", Some("Ride")),
            &ride,
        );
        assert_same_performances(
            &super::pooled::section_performances(&engine.db, "s0", Some("Run")),
            &run,
        );
        assert!(run.records.is_empty(), "the only activity is a ride");
    }

    /// One excluded traversal of `s0` by `a1`, on the eight-point track whose
    /// stream is sampled every ten seconds.
    fn exclude_traversal(
        engine: &mut PersistentEngine,
        start_index: u32,
        end_index: u32,
        lap: Option<(f64, f64)>,
    ) {
        engine
            .db
            .execute(
                "UPDATE section_activities SET start_index = ?1, end_index = ?2,
                    lap_time = ?3, lap_pace = ?4, avg_hr = 151.0, coverage = 0.97, excluded = 1
                 WHERE section_id = 's0' AND activity_id = 'a1'",
                params![
                    start_index,
                    end_index,
                    lap.map(|(t, _)| t),
                    lap.map(|(_, p)| p)
                ],
            )
            .unwrap();
    }

    fn only_excluded_lap(engine: &mut PersistentEngine) -> Option<crate::SectionLap> {
        let records = engine
            .section_performances_of("s0", None, super::laps::Rows::Excluded)
            .records;
        assert!(records.len() <= 1, "one activity, at most one record");
        records.into_iter().next().map(|r| {
            assert_eq!(r.laps.len(), 1, "one excluded traversal, one lap");
            r.laps.into_iter().next().expect("one lap")
        })
    }

    /// Scenario: the athlete excluded a traversal whose lap the backfill had
    /// already written, then turns on show excluded.
    ///
    /// Expected behaviour: the excluded attempt comes back with its stored
    /// lap, heart rate and measured coverage, the fields the included read
    /// carries, so the dimmed dot and its record rules match the included ones.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_excluded_attempt_carries_its_stored_lap_heart_rate_and_coverage() {
        let mut engine = engine_with_null_laps(1);
        seed_metrics(&mut engine, "a1");
        exclude_traversal(&mut engine, 1, 8, Some((33.0, 400.0 / 33.0)));

        let lap = only_excluded_lap(&mut engine).expect("the excluded attempt is listed");
        assert_eq!(lap.time, 33.0);
        assert_eq!(lap.avg_hr, Some(151.0));
        assert_eq!(lap.coverage, Some(0.97));
    }

    /// An excluded traversal with no cached lap is timed by the backfill like
    /// any other: between the section's gates, whatever indices the detector
    /// cut it at, including a cut that runs to the last point of the track.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_excluded_attempt_with_no_cached_lap_is_timed_between_the_gates() {
        for (start_index, end_index) in [(1, 8), (0, 8)] {
            let mut engine = engine_with_null_laps(1);
            seed_metrics(&mut engine, "a1");
            exclude_traversal(&mut engine, start_index, end_index, None);
            assert!(
                only_excluded_lap(&mut engine).is_none(),
                "untimed until the backfill runs"
            );

            engine.backfill_section_performance_cache();

            let lap = only_excluded_lap(&mut engine).expect("timed by the backfill");
            assert_eq!(lap.time, 70.0, "cut {start_index}..{end_index}");
        }
    }

    /// A stream longer than its track is not in the track's index space, so
    /// it gives no lap rather than one read at the shifted window.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_excluded_attempt_on_a_stream_longer_than_its_track_has_no_lap() {
        let mut engine = engine_with_null_laps(1);
        seed_metrics(&mut engine, "a1");
        engine
            .store_time_stream("a1", &[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
            .unwrap();
        exclude_traversal(&mut engine, 1, 8, None);
        engine.backfill_section_performance_cache();

        assert!(only_excluded_lap(&mut engine).is_none());
    }

    /// An activity outside the synced window has no row in the memory tier,
    /// and its name and date are still in SQLite.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_excluded_attempt_outside_the_memory_tier_is_still_listed() {
        let mut engine = engine_with_null_laps(1);
        seed_metrics(&mut engine, "a1");
        engine.activity_metrics.remove("a1");
        exclude_traversal(&mut engine, 1, 8, Some((33.0, 400.0 / 33.0)));

        let records = engine
            .section_performances_of("s0", None, super::laps::Rows::Excluded)
            .records;
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].activity_name, "a1 ride");
    }

    /// Scenario: two rides over one section, the detector cutting the slower
    /// one over more of the ground and the faster one over less. Timed by the
    /// samples each cut kept, the faster ride read as the slower.
    ///
    /// Expected behaviour: both are timed between the section's gates, the
    /// record is the shorter time, and no lap's pace is above the record's.
    #[test]
    fn a_lap_cut_short_does_not_outrun_the_record_on_the_chart() {
        let mut engine = engine_with_null_laps(1);
        // A second ride over the same ground, sampled twice as densely.
        let dense: Vec<GpsPoint> = (0..15)
            .map(|i| GpsPoint {
                latitude: 46.2 + i as f64 * 0.0005,
                longitude: 7.3,
                elevation: None,
            })
            .collect();
        engine
            .add_activity("a2".to_string(), dense, "Ride".to_string())
            .unwrap();
        let mut slow_dense: Vec<u32> = (0..15).map(|i| i * 5).collect();
        slow_dense[14] = 75;
        engine.store_time_stream("a2", &slow_dense).unwrap();
        seed_metrics(&mut engine, "a1");
        seed_metrics(&mut engine, "a2");
        // The slow ride is cut over samples 1 to 13, which are 60 s apart, and
        // the quick one over the whole track.
        engine
            .db
            .execute(
                "UPDATE section_activities SET start_index = 0, end_index = 8, distance_meters = 400.0",
                [],
            )
            .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO section_activities (section_id, activity_id, direction,
                    start_index, end_index, distance_meters)
                 VALUES ('s0', 'a2', 'same', 1, 14, 365.0)",
                [],
            )
            .unwrap();
        engine.backfill_section_performance_cache();

        let result = engine.get_section_performances_filtered("s0", None);

        let lap_of = |activity: &str| {
            result
                .records
                .iter()
                .find(|r| r.activity_id == activity)
                .and_then(|r| r.laps.first())
                .cloned()
                .expect("a timed lap")
        };
        let (quick, slow) = (lap_of("a1"), lap_of("a2"));
        assert_eq!(quick.time, 70.0);
        assert_eq!(slow.time, 75.0);
        let record = result.best_forward_record.as_ref().expect("a record");
        for lap in [&quick, &slow] {
            assert!(
                lap.pace <= record.best_pace,
                "{} plotted above the record",
                lap.id
            );
            assert!((lap.pace - 400.0 / lap.time).abs() < 1e-9);
        }
    }

    /// An activity the section rows name, with the name and date a record
    /// carries. `add_activity` stores a track, not a metrics row.
    fn seed_metrics(engine: &mut PersistentEngine, id: &str) {
        engine
            .set_activity_metrics(vec![crate::ActivityMetrics {
                activity_id: id.to_string(),
                name: format!("{id} ride"),
                date: 1_700_000_000,
                distance: 40_000.0,
                moving_time: 3_600,
                elapsed_time: 3_700,
                elevation_gain: 400.0,
                avg_hr: None,
                avg_power: None,
                sport_type: "Ride".to_string(),
                training_load: None,
                ftp: None,
                power_zone_times: None,
                hr_zone_times: None,
            }])
            .unwrap();
    }

    fn assert_same_performances(
        pooled: &super::SectionPerformanceResult,
        locked: &super::SectionPerformanceResult,
    ) {
        let key = |r: &super::SectionPerformanceResult| {
            (
                r.records
                    .iter()
                    .map(|p| {
                        (
                            p.activity_id.clone(),
                            p.activity_name.clone(),
                            p.activity_date,
                            p.lap_count,
                            format!("{:.6}", p.best_time),
                            format!("{:.6}", p.best_pace),
                            format!("{:.6}", p.avg_time),
                            p.direction.clone(),
                            p.laps
                                .iter()
                                .map(|l| {
                                    (
                                        l.id.clone(),
                                        format!("{:.6}", l.time),
                                        format!("{:.6}", l.pace),
                                        l.direction.clone(),
                                        l.start_index,
                                        l.end_index,
                                    )
                                })
                                .collect::<Vec<_>>(),
                        )
                    })
                    .collect::<Vec<_>>(),
                r.best_forward_record
                    .as_ref()
                    .map(|b| (b.activity_id.clone(), format!("{:.6}", b.best_time))),
                r.best_reverse_record
                    .as_ref()
                    .map(|b| (b.activity_id.clone(), format!("{:.6}", b.best_time))),
                r.forward_stats.as_ref().map(|s| (s.count, s.last_activity)),
                r.reverse_stats.as_ref().map(|s| (s.count, s.last_activity)),
            )
        };
        assert_eq!(key(pooled), key(locked));
    }

    use super::super::super::PersistentEngine;
    use super::super::super::commit_counter;
    use super::attempt_standing;
    use crate::RoutePerformance;
    use tracematch::GpsPoint;

    fn engine_with_null_laps(sections: usize) -> PersistentEngine {
        let mut engine = PersistentEngine::in_memory().unwrap();
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint {
                latitude: 46.2 + i as f64 * 0.001,
                longitude: 7.3,
                elevation: None,
            })
            .collect();
        let line = serde_json::to_string(
            &coords
                .iter()
                .map(|p| [p.latitude, p.longitude])
                .collect::<Vec<[f64; 2]>>(),
        )
        .unwrap();
        engine
            .add_activity("a1".to_string(), coords, "Ride".to_string())
            .unwrap();
        engine
            .store_time_stream("a1", &[0, 10, 20, 30, 40, 50, 60, 70])
            .unwrap();
        for s in 0..sections {
            let sid = format!("s{s}");
            engine
                .db
                .execute(
                    "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                        distance_meters, is_user_defined, version, created_at,
                        bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                     VALUES (?, 'auto', ?, 'Ride', ?, 400.0, 0, 1, '2026-01-01T00:00:00Z',
                        46.2, 46.21, 7.3, 7.31)",
                    params![sid, format!("Section {s}"), line],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters)
                     VALUES (?, 'a1', 'same', 1, 8, 400.0)",
                    params![sid],
                )
                .unwrap();
        }
        engine
    }

    /// Statements SQLite ran, for counting the whole-table scan the backfill
    /// makes. The trace hook takes a plain function pointer, so the sink
    /// is a static rather than a captured counter.
    mod traced {
        use crate::poison::Recover;
        use std::sync::Mutex;

        static SQL: Mutex<Vec<String>> = Mutex::new(Vec::new());

        pub fn record(sql: &str) {
            SQL.lock_recover().push(sql.to_string());
        }

        pub fn reset() {
            SQL.lock_recover().clear();
        }

        /// How many statements ran the backfill's own scan. Its predicate,
        /// rather than any mention of the column: the lap sensor enrichment
        /// pass reads the same table on `lap_time IS NULL OR avg_hr IS NULL`.
        pub fn lap_scans() -> usize {
            SQL.lock_recover()
                .iter()
                .filter(|sql| sql.contains("WHERE sa.lap_time IS NULL AND sa.time_empty = 0"))
                .count()
        }
    }

    /// Statements that read a stored time stream by activity id. Its own sink,
    /// so a statement traced by another test cannot reach this count.
    mod stream_reads {
        use std::sync::atomic::{AtomicUsize, Ordering};

        static READS: AtomicUsize = AtomicUsize::new(0);

        pub fn record(sql: &str) {
            if sql.contains("FROM time_streams WHERE activity_id") {
                READS.fetch_add(1, Ordering::Relaxed);
            }
        }

        pub fn count() -> usize {
            READS.load(Ordering::Relaxed)
        }
    }

    /// Scenario: a GPS sync stores one activity's stream, then finalises the
    /// batch.
    ///
    /// Expected behaviour: the per-activity store runs no lap scan. The
    /// backfill's query has no index leading on `lap_time`, so a 490-activity
    /// sync paid 490 whole-table scans under the write lock, each finding
    /// nothing, because the attach fills `lap_time` at insert anyway.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn storing_a_stream_leaves_the_lap_scan_to_the_batch_tail() {
        let mut engine = engine_with_null_laps(1);
        crate::test_trace::trace_statements!(engine.db, traced::record);

        traced::reset();
        engine.store_time_streams_flat(&["a1".to_string()], &[0, 10, 20, 30, 40, 50, 60, 70], &[0]);
        assert_eq!(traced::lap_scans(), 0, "the ingest path scans nothing");

        traced::reset();
        engine.attach_finalize(0, false);
        assert_eq!(traced::lap_scans(), 1, "the batch tail scans once");

        crate::test_trace::untrace(&mut engine.db);
    }

    /// The lazy populate the section screen triggers had the same one-commit-
    /// per-lap shape as the indicator backfill.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn populating_many_laps_is_one_commit() {
        let mut engine = engine_with_null_laps(12);
        let commits = commit_counter::watch(&mut engine);

        assert_eq!(engine.backfill_section_performance_cache(), 12);

        assert_eq!(commit_counter::count(&commits), 1);
        let nulls: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM section_activities WHERE lap_time IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(nulls, 0);
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn populating_nothing_commits_nothing() {
        let mut engine = engine_with_null_laps(2);
        engine.backfill_section_performance_cache();
        let commits = commit_counter::watch(&mut engine);

        assert_eq!(engine.backfill_section_performance_cache(), 0);

        assert_eq!(commit_counter::count(&commits), 0);
    }

    /// Scenario: every activity in a library has a stored stream and one
    /// untimed lap on the same section, and the backfill runs once over all of
    /// them.
    ///
    /// Expected behaviour: the streams are read in batches of the track pool's
    /// chunk size, one statement per batch, rather than one per activity. Every
    /// lap is still timed.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn backfilling_many_activities_reads_their_streams_in_batches() {
        const ACTIVITIES: usize = 301;
        let mut engine = PersistentEngine::in_memory().unwrap();
        let coords: Vec<GpsPoint> = (0..8)
            .map(|i| GpsPoint {
                latitude: 46.2 + i as f64 * 0.001,
                longitude: 7.3,
                elevation: None,
            })
            .collect();
        let line = serde_json::to_string(
            &coords
                .iter()
                .map(|p| [p.latitude, p.longitude])
                .collect::<Vec<[f64; 2]>>(),
        )
        .unwrap();
        engine
            .db
            .execute(
                "INSERT INTO sections (id, section_type, name, sport_type, polyline_json,
                    distance_meters, is_user_defined, version, created_at,
                    bounds_min_lat, bounds_max_lat, bounds_min_lng, bounds_max_lng)
                 VALUES ('s0', 'auto', 'Section 0', 'Ride', ?, 400.0, 0, 1,
                    '2026-01-01T00:00:00Z', 46.2, 46.21, 7.3, 7.31)",
                params![line],
            )
            .unwrap();
        let times =
            crate::persistence::codec::serialize(&vec![0u32, 10, 20, 30, 40, 50, 60, 70]).unwrap();
        for i in 0..ACTIVITIES {
            let activity_id = format!("a{i}");
            engine
                .add_activity(activity_id.clone(), coords.clone(), "Ride".to_string())
                .unwrap();
            // Written past the engine's stream cache, so each read is a row read.
            engine
                .db
                .execute(
                    "INSERT INTO time_streams (activity_id, times, point_count)
                     VALUES (?, ?, 8)",
                    params![activity_id, times],
                )
                .unwrap();
            engine
                .db
                .execute(
                    "INSERT INTO section_activities (section_id, activity_id, direction,
                        start_index, end_index, distance_meters)
                     VALUES ('s0', ?, 'same', 1, 8, 400.0)",
                    params![activity_id],
                )
                .unwrap();
        }

        crate::test_trace::trace_statements!(engine.db, stream_reads::record);
        let examined = engine.backfill_section_performance_cache();
        crate::test_trace::untrace(&mut engine.db);

        assert_eq!(examined, ACTIVITIES);
        assert_eq!(
            stream_reads::count(),
            ACTIVITIES.div_ceil(crate::persistence::sections::track_pool::CHUNK_SIZE),
            "one read per batch of activities"
        );
        let untimed: i64 = engine
            .db
            .query_row(
                "SELECT COUNT(*) FROM section_activities WHERE lap_time IS NULL",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(untimed, 0);
    }

    fn perf(activity_id: &str, moving_time: u32) -> RoutePerformance {
        RoutePerformance {
            activity_id: activity_id.to_string(),
            name: activity_id.to_string(),
            date: crate::WholeNumber(1_700_000_000),
            speed: 1.0,
            duration: moving_time,
            moving_time,
            distance: 1000.0,
            elevation_gain: 0.0,
            avg_hr: None,
            avg_power: None,
            is_current: false,
            direction: "same".to_string(),
            match_percentage: None,
            outside_distance_band: false,
            is_record: false,
        }
    }

    fn five() -> Vec<RoutePerformance> {
        vec![
            perf("a", 300),
            perf("b", 320),
            perf("c", 340),
            perf("d", 360),
            perf("e", 380),
        ]
    }

    #[test]
    fn test_attempt_standing_of_five_beats_the_share_of_attempts_behind_it() {
        // (label, current attempt, percentile)
        let cases = [
            (
                "test_attempt_standing_fastest_of_five_beat_every_other",
                "a",
                100.0,
            ),
            (
                "test_attempt_standing_middle_of_five_beat_half_the_others",
                "c",
                50.0,
            ),
        ];
        for (label, current, percentile) in cases {
            assert_eq!(
                attempt_standing(&five(), Some(current)),
                (5, Some(percentile)),
                "{label}"
            );
        }
    }

    #[test]
    fn test_attempt_standing_four_attempts_carry_no_percentile() {
        let four = &five()[..4];
        assert_eq!(attempt_standing(four, Some("a")), (4, None));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_attempt_standing_slowest_of_five() {
        assert_eq!(attempt_standing(&five(), Some("e")), (5, Some(0.0)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_attempt_standing_lone_attempt() {
        assert_eq!(attempt_standing(&[perf("a", 300)], Some("a")), (1, None));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_attempt_standing_ignores_zero_moving_time() {
        let attempts = vec![
            perf("a", 300),
            perf("b", 0),
            perf("c", 340),
            perf("d", 360),
            perf("e", 380),
            perf("f", 400),
        ];
        assert_eq!(attempt_standing(&attempts, Some("a")), (5, Some(100.0)));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_attempt_standing_current_without_a_standing_carries_no_percentile() {
        // (label, attempts, current attempt, expected standing)
        let cases = vec![
            (
                "test_attempt_standing_current_without_moving_time",
                vec![perf("a", 300), perf("b", 0)],
                "b",
                (1, None),
            ),
            (
                "test_attempt_standing_current_off_the_route",
                vec![perf("a", 300), perf("b", 320)],
                "z",
                (2, None),
            ),
        ];
        for (label, attempts, current, expected) in cases {
            assert_eq!(
                attempt_standing(&attempts, Some(current)),
                expected,
                "{label}"
            );
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_attempt_standing_without_a_current_activity() {
        let attempts = vec![perf("a", 300), perf("b", 320)];
        assert_eq!(attempt_standing(&attempts, None), (2, None));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_attempt_standing_empty_route() {
        assert_eq!(attempt_standing(&[], Some("a")), (0, None));
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn test_attempt_standing_ties_are_not_slower() {
        let attempts = vec![
            perf("a", 300),
            perf("b", 300),
            perf("c", 400),
            perf("d", 400),
            perf("e", 400),
        ];
        // 3 of the 4 others are slower, the tie is not
        assert_eq!(attempt_standing(&attempts, Some("a")), (5, Some(75.0)));
    }
}

#[cfg(test)]
mod portion_coverage_tests {
    use super::CoverageLine;
    use crate::GpsPoint;

    fn portion_coverage(
        line: &[GpsPoint],
        track: &[GpsPoint],
        start_index: u32,
        end_index: u32,
    ) -> Option<f64> {
        CoverageLine::new(line.to_vec()).coverage(track, start_index, end_index)
    }

    /// A square of about 400 m a side, sampled every ~10 m, as `n` fixes
    /// starting `offset` fixes round from the south-west corner.
    fn square(offset: usize, n: usize) -> Vec<GpsPoint> {
        const SIDE: usize = 40;
        const STEP: f64 = 0.0001;
        (0..n)
            .map(|k| {
                let i = (offset + k) % (4 * SIDE);
                let (side, t) = (i / SIDE, (i % SIDE) as f64 * STEP);
                let full = SIDE as f64 * STEP;
                let (dlat, dlng) = match side {
                    0 => (0.0, t),
                    1 => (t, full),
                    2 => (full, full - t),
                    _ => (full - t, 0.0),
                };
                GpsPoint {
                    latitude: 46.2 + dlat,
                    longitude: 7.3 + dlng,
                    elevation: None,
                }
            })
            .collect()
    }

    /// Scenario: a closed loop section ridden once round, starting at the
    /// gate, starting mid-loop, and ending a metre short of or past the join.
    ///
    /// Expected behaviour: the whole lap reads as covering the loop however
    /// the first and last fixes snap to the closing vertex.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn a_whole_lap_of_a_closed_loop_covers_it() {
        let line = square(0, 161);
        for (start, len) in [(0, 161), (0, 160), (37, 161), (37, 160), (101, 162)] {
            let track = square(start, len);
            let c = portion_coverage(&line, &track, 0, len as u32).unwrap();
            assert!(c >= 0.9, "start {start} len {len}: coverage {c}");
        }
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn half_a_closed_loop_covers_about_half() {
        let line = square(0, 161);
        let track = square(37, 81);
        let c = portion_coverage(&line, &track, 0, 81).unwrap();
        assert!((c - 0.5).abs() < 0.05, "coverage {c}");
    }

    #[test]
    fn a_lap_ridden_the_other_way_round_covers_the_loop() {
        let line = square(0, 161);
        let mut track = square(37, 161);
        track.reverse();
        let c = portion_coverage(&line, &track, 0, 161).unwrap();
        assert!(c >= 0.9, "coverage {c}");
    }

    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn an_open_line_still_reads_end_to_end() {
        let line = square(0, 81);
        let c = portion_coverage(&line, &line, 0, 81).unwrap();
        assert!((c - 1.0).abs() < 1e-9, "coverage {c}");
    }
}
