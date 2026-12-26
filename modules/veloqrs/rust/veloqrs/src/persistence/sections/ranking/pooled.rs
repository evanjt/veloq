use std::collections::{BTreeMap, HashMap};

use rusqlite::Connection;

use super::{stale_cutoff, wall_now};

use super::complete_traversal_clause;

use super::{
    ENGAGEMENT_WEIGHT, RECENCY_WEIGHT, TRAVERSALS_BY_SPORT, TREND_DEADBAND, TraversalRow,
    engagement_score, improvement_signal, recency_score,
};

/// The sections a workout list is built over, before any performance is
/// read: the ranked list, or when nothing ranks, the outing-floored
/// traversal sort over summaries.
pub(crate) enum WorkoutCandidates {
    Ranked(Vec<crate::FfiRankedSection>),
    Summaries(Vec<crate::sections::SectionSummary>),
}

pub(crate) fn workout_candidates(
    conn: &Connection,
    sport_type: &str,
    limit: u32,
    names: &BTreeMap<String, String>,
) -> WorkoutCandidates {
    let ranked = ranked_sections(conn, sport_type, limit, None, names);
    if !ranked.is_empty() {
        return WorkoutCandidates::Ranked(ranked);
    }

    // Fallback: traversal sort over summaries, floored on outings.
    let mut summaries: Vec<_> =
        crate::persistence::sections::queries::pooled::section_summaries_filtered(
            conn, None, true, names,
        )
        .into_iter()
        .filter(|s| crate::persistence::PersistentEngine::summary_covers_sport(s, sport_type))
        .filter(|s| s.activity_count >= 5)
        .collect();
    summaries.sort_by_key(|b| std::cmp::Reverse(b.visit_count));
    summaries.truncate(limit as usize);
    WorkoutCandidates::Summaries(summaries)
}

/// The workout rows, each candidate enriched with its performances. The
/// lock holder reads those through its own cache and a pooled reader
/// through the reader's, and both give the same set.
pub(crate) fn workout_sections(
    candidates: WorkoutCandidates,
    now: i64,
    mut performances: impl FnMut(&str) -> crate::SectionPerformanceResult,
) -> Vec<crate::FfiWorkoutSection> {
    match candidates {
        WorkoutCandidates::Ranked(ranked) => ranked
            .into_iter()
            .map(|rs| {
                let perf = performances(&rs.section_id);
                super::enrich_from_ranked(rs, perf, now)
            })
            .collect(),
        WorkoutCandidates::Summaries(summaries) => summaries
            .into_iter()
            .filter_map(|summary| {
                let perf = performances(&summary.id);
                if perf.records.is_empty() {
                    return None;
                }
                Some(super::enrich_from_summary(summary, perf, now))
            })
            .collect(),
    }
}

/// What the relevance score needs from one section's history in one sport.
///
/// Everything but the recency, the engagement and the card's strip of
/// recent efforts: those depend on today's date, on the other sections or
/// on the laps the card keeps, so they are worked out when the read
/// composes a ranked section. Stored in `section_rank_inputs`.
pub(super) struct RankInputs {
    section_id: String,
    section_name: String,
    traversal_count: u32,
    last_date: i64,
    improvement_score: f64,
    improvement_change: Option<f64>,
    improvement_basis: Option<crate::FfiImprovementBasis>,
    improvement_since: Option<f64>,
    anomaly_score: f64,
    best_time_secs: f64,
    best_date: Option<f64>,
    median_recent_secs: f64,
    trend: i8,
}

fn basis_to_i64(basis: crate::FfiImprovementBasis) -> i64 {
    match basis {
        crate::FfiImprovementBasis::MedianOfThree => 0,
        crate::FfiImprovementBasis::FirstToLast => 1,
    }
}

fn basis_from_i64(value: i64) -> crate::FfiImprovementBasis {
    if value == 1 {
        crate::FfiImprovementBasis::FirstToLast
    } else {
        crate::FfiImprovementBasis::MedianOfThree
    }
}

/// One section's inputs from its traversals in one sport, oldest first.
///
/// Improvement, anomaly, best, median and trend describe the
/// effort the athlete last made, so they read the laps in the latest lap's
/// own direction. The count and the last date keep counting every lap.
fn inputs_of(rows: &[&TraversalRow]) -> RankInputs {
    let latest_direction = rows.last().map(|r| r.direction.as_str());
    let dir_efforts: Vec<crate::stats::trend::DatedTime> = rows
        .iter()
        .filter(|r| Some(r.direction.as_str()) == latest_direction)
        .map(|r| crate::stats::trend::DatedTime {
            date: r.activity_date,
            time: r.lap_time,
        })
        .collect();
    let dir_times: Vec<f64> = dir_efforts.iter().map(|e| e.time).collect();
    // The trend counts outings, not passes: the quickest lap of each
    // activity, so laps of one outing cannot fill a window.
    let outings = crate::stats::trend::quickest_per_outing(
        rows.iter()
            .filter(|r| Some(r.direction.as_str()) == latest_direction)
            .map(|r| {
                (
                    r.activity_id.as_str(),
                    crate::stats::trend::DatedTime {
                        date: r.activity_date,
                        time: r.lap_time,
                    },
                )
            }),
    );

    // The improvement and the trend count back from the newest effort and
    // stop at the reach, so a section ridden a lot years ago is not judged
    // against those years.
    let improvement = improvement_signal(&crate::stats::trend::within_reach(
        &dir_efforts,
        dir_efforts.last().map_or(0, |e| e.date),
    ));

    // Z-score of the most recent effort against the efforts in its direction
    let anomaly_score = if dir_times.len() >= 3 {
        let mean = dir_times.iter().sum::<f64>() / dir_times.len() as f64;
        let variance =
            dir_times.iter().map(|t| (t - mean).powi(2)).sum::<f64>() / dir_times.len() as f64;
        let std_dev = variance.sqrt();
        if std_dev > 0.0 {
            let latest = *dir_times.last().unwrap();
            // Normalise: z of 0 = 0, z of 3+ = 1.0
            (((latest - mean) / std_dev).abs() / 3.0).min(1.0)
        } else {
            0.0
        }
    } else {
        0.0
    };

    // The best and its date read the laps that may stand for a record: an
    // estimated lap is the best only in a direction with no other.
    let standing = crate::persistence::records::standing_tier(
        rows.iter()
            .copied()
            .filter(|r| Some(r.direction.as_str()) == latest_direction)
            .collect(),
        |r| r.estimated,
    );
    let best_time_secs = standing
        .iter()
        .map(|r| r.lap_time)
        .fold(f64::INFINITY, f64::min);
    // The date of that fastest lap, which is what the stale-PR card reads
    // the athlete's fitness at. Ties take the earliest, since that is when
    // the standard was first set.
    let best_date = standing
        .iter()
        .filter(|r| r.lap_time.is_finite())
        .min_by(|a, b| a.lap_time.total_cmp(&b.lap_time))
        .map(|r| r.activity_date as f64);

    let median_recent_secs = if dir_times.len() >= 3 {
        let n = dir_times.len();
        let mut recent: Vec<f64> = dir_times[n.saturating_sub(3)..].to_vec();
        recent.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        recent[recent.len() / 2]
    } else if !dir_times.is_empty() {
        let mut all = dir_times.clone();
        all.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        all[all.len() / 2]
    } else {
        0.0
    };

    RankInputs {
        section_id: rows[0].section_id.clone(),
        section_name: rows[0].section_name.clone(),
        traversal_count: rows.len() as u32,
        last_date: rows.last().map(|r| r.activity_date).unwrap_or(0),
        improvement_score: improvement.score,
        improvement_change: improvement.change,
        improvement_basis: improvement.basis,
        improvement_since: improvement.since.map(|date| date as f64),
        anomaly_score,
        best_time_secs: if best_time_secs.is_finite() {
            best_time_secs
        } else {
            0.0
        },
        best_date,
        median_recent_secs,
        trend: crate::stats::trend::outing_trend(&outings, TREND_DEADBAND),
    }
}

/// The ranked section a section's inputs make, with the terms that depend
/// on the other sections and on today.
fn compose(
    inputs: &RankInputs,
    max_traversal_count: usize,
    now_secs: i64,
    recent_efforts: Vec<crate::FfiSeriesPoint>,
) -> crate::FfiRankedSection {
    let days_since_last = crate::calendar_days_between(inputs.last_date, now_secs);
    let recency_score = recency_score(days_since_last);

    let engagement_score = engagement_score(inputs.traversal_count, max_traversal_count);

    let relevance_score = RECENCY_WEIGHT * recency_score
        + 0.30 * inputs.improvement_score
        + 0.20 * inputs.anomaly_score
        + ENGAGEMENT_WEIGHT * engagement_score;

    crate::FfiRankedSection {
        section_id: inputs.section_id.clone(),
        section_name: inputs.section_name.clone(),
        relevance_score,
        recency_score,
        improvement_score: inputs.improvement_score,
        improvement_change: inputs.improvement_change,
        improvement_basis: inputs.improvement_basis,
        improvement_since: inputs.improvement_since,
        anomaly_score: inputs.anomaly_score,
        engagement_score,
        traversal_count: inputs.traversal_count,
        best_time_secs: inputs.best_time_secs,
        median_recent_secs: inputs.median_recent_secs,
        days_since_last,
        trend: inputs.trend,
        recent_efforts,
        best_activity_id: None,
    }
}

/// The traversals of every section the scope selects, grouped by the
/// activity's sport, oldest first within a section. The scope is an `AND`
/// clause over `s`, or empty for every section.
fn try_traversals_by_sport(
    conn: &Connection,
    scope: &str,
) -> rusqlite::Result<HashMap<String, Vec<TraversalRow>>> {
    let sql = format!(
        "{}{}{} ORDER BY s.id, am.date ASC, sa.activity_id, sa.start_index",
        TRAVERSALS_BY_SPORT,
        complete_traversal_clause("sa", "s"),
        scope
    );
    let mut stmt = conn.prepare(&sql)?;
    let mut by_sport = HashMap::new();
    collect_traversals(&mut stmt, [], &mut by_sport)?;
    Ok(by_sport)
}

/// The traversals of the named sections only, one keyed read each, so the
/// cost follows the sections named and not the sections the library holds.
/// Sections come out one after another, which is the order
/// `inputs_by_sport` groups by.
fn try_traversals_of_sections(
    conn: &Connection,
    section_ids: &[String],
) -> rusqlite::Result<HashMap<String, Vec<TraversalRow>>> {
    let sql = format!(
        "{}{} AND s.id = ? ORDER BY am.date ASC, sa.activity_id, sa.start_index",
        TRAVERSALS_BY_SPORT,
        complete_traversal_clause("sa", "s"),
    );
    let mut stmt = conn.prepare(&sql)?;
    let mut by_sport = HashMap::new();
    for id in section_ids {
        collect_traversals(&mut stmt, [id], &mut by_sport)?;
    }
    Ok(by_sport)
}

fn collect_traversals<P: rusqlite::Params>(
    stmt: &mut rusqlite::Statement<'_>,
    params: P,
    by_sport: &mut HashMap<String, Vec<TraversalRow>>,
) -> rusqlite::Result<()> {
    let rows = stmt.query_map(params, |row| {
        Ok((
            row.get::<_, String>(4)?,
            TraversalRow {
                section_id: row.get(0)?,
                section_name: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                lap_time: row.get(2)?,
                activity_date: row.get(3)?,
                direction: row.get(5)?,
                activity_id: row.get(6)?,
                estimated: crate::persistence::sections::lap_timing::is_estimated(row.get(7)?),
            },
        ))
    })?;
    for row in rows {
        let (sport, row) = row?;
        by_sport.entry(sport).or_default().push(row);
    }
    Ok(())
}

/// The ids of the sections the marks name, read once so every statement
/// after it is keyed by id and none scans a table to find them.
fn dirty_section_ids(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare(DIRTY_SECTIONS)?;
    stmt.query_map([], |r| r.get(0))?.collect()
}

/// Every traversal of every visible section, grouped by sport. The scan
/// the stored inputs replace, kept as the reference they are tested
/// against.
#[cfg(test)]
pub(super) fn traversals_by_sport(conn: &Connection) -> HashMap<String, Vec<TraversalRow>> {
    try_traversals_by_sport(conn, "").unwrap_or_default()
}

/// Each section's inputs in each sport, from rows ordered by section.
fn inputs_by_sport(by_sport: HashMap<String, Vec<TraversalRow>>) -> Vec<(String, RankInputs)> {
    let mut out = Vec::new();
    for (sport, rows) in by_sport {
        let mut start = 0;
        while start < rows.len() {
            let id = &rows[start].section_id;
            let end = rows[start..]
                .iter()
                .position(|r| &r.section_id != id)
                .map_or(rows.len(), |n| start + n);
            let group: Vec<&TraversalRow> = rows[start..end].iter().collect();
            out.push((sport.clone(), inputs_of(&group)));
            start = end;
        }
    }
    out
}

/// The sections the triggers have marked since their rows were last
/// written, directly or through an activity whose date or sport changed.
const DIRTY_SECTIONS: &str = "SELECT section_id FROM section_rank_dirty
         UNION SELECT section_id FROM section_activities
               WHERE activity_id IN (SELECT activity_id FROM section_rank_dirty_activity)";

/// Whether any mark stands.
fn anything_marked(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM section_rank_dirty)
                 OR EXISTS (SELECT 1 FROM section_rank_dirty_activity)",
        [],
        |r| r.get(0),
    )
}

/// Recompute the stored inputs of every section the triggers have marked,
/// and clear the marks, in one savepoint. Called as a write commits, so a
/// read finds nothing marked and never touches a traversal it does not
/// keep.
pub(crate) fn refresh_rank_inputs(conn: &Connection) -> rusqlite::Result<usize> {
    if !anything_marked(conn)? {
        return Ok(0);
    }
    conn.execute_batch("SAVEPOINT rank_inputs")?;
    let written = (|| -> rusqlite::Result<usize> {
        let dirty = dirty_section_ids(conn)?;
        let fresh = inputs_by_sport(try_traversals_of_sections(conn, &dirty)?);
        let mut delete = conn.prepare("DELETE FROM section_rank_inputs WHERE section_id = ?")?;
        for id in &dirty {
            delete.execute([id])?;
        }
        let mut insert = conn.prepare(
            "INSERT OR REPLACE INTO section_rank_inputs
                    (section_id, sport_type, traversal_count, last_date, improvement_score,
                     improvement_change, improvement_basis, improvement_since, anomaly_score,
                     best_time_secs, best_date, median_recent_secs, trend)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )?;
        for (sport, i) in &fresh {
            insert.execute(rusqlite::params![
                i.section_id,
                sport,
                i.traversal_count,
                i.last_date,
                i.improvement_score,
                i.improvement_change,
                i.improvement_basis.map(basis_to_i64),
                i.improvement_since,
                i.anomaly_score,
                i.best_time_secs,
                i.best_date,
                i.median_recent_secs,
                i.trend,
            ])?;
        }
        // The badges are owed the same sections the marks name, and the
        // marks are about to go.
        crate::persistence::indicators::ensure_owed_table(conn)?;
        let mut owe =
            conn.prepare("INSERT OR IGNORE INTO temp.indicator_owed (section_id) VALUES (?)")?;
        for id in &dirty {
            owe.execute([id])?;
        }
        conn.execute("DELETE FROM section_rank_dirty", [])?;
        conn.execute("DELETE FROM section_rank_dirty_activity", [])?;
        Ok(fresh.len())
    })();
    match written {
        Ok(n) => {
            conn.execute_batch("RELEASE SAVEPOINT rank_inputs")?;
            Ok(n)
        }
        Err(e) => {
            let _ = conn
                .execute_batch("ROLLBACK TO SAVEPOINT rank_inputs; RELEASE SAVEPOINT rank_inputs");
            Err(e)
        }
    }
}

/// Every visible section's inputs by sport: the stored rows of the
/// sections nothing has marked, and a fresh computation over the traversals
/// of the ones something has.
///
/// Both halves read one snapshot. A commit between them that marked a
/// section the stored half kept would rank it twice, and one that cleared
/// a mark the stored half skipped would drop it.
/// Each visible section with a counted traversal in one of the sports, as
/// (section id, traversals, last date), the traversals and the date taken
/// over those sports alone. Read from the stored rank inputs.
pub(crate) fn traversals_in(conn: &Connection, sports: &[&str]) -> Vec<(String, u32, i64)> {
    let mut by_section: BTreeMap<String, (u32, i64)> = BTreeMap::new();
    let by_sport = read_inputs(conn);
    for sport in sports {
        for inputs in by_sport.get(*sport).into_iter().flatten() {
            let entry = by_section
                .entry(inputs.section_id.clone())
                .or_insert((0, i64::MIN));
            entry.0 += inputs.traversal_count;
            entry.1 = entry.1.max(inputs.last_date);
        }
    }
    by_section
        .into_iter()
        .filter(|(_, (count, _))| *count > 0)
        .map(|(id, (count, last))| (id, count, last))
        .collect()
}

fn read_inputs(conn: &Connection) -> HashMap<String, Vec<RankInputs>> {
    if let Err(e) = conn.execute_batch("SAVEPOINT rank_read") {
        log::error!("veloqrs: [RankedSections] Failed to open the read: {}", e);
        return read_inputs_unscoped(conn);
    }
    let by_sport = read_inputs_unscoped(conn);
    if let Err(e) = conn.execute_batch("RELEASE SAVEPOINT rank_read") {
        log::error!("veloqrs: [RankedSections] Failed to close the read: {}", e);
        let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT rank_read; RELEASE SAVEPOINT rank_read");
    }
    by_sport
}

fn read_inputs_unscoped(conn: &Connection) -> HashMap<String, Vec<RankInputs>> {
    let mut by_sport: HashMap<String, Vec<RankInputs>> = HashMap::new();
    let stored = conn.prepare(&format!(
        "SELECT i.sport_type, i.section_id, s.name, i.traversal_count, i.last_date,
                    i.improvement_score, i.improvement_change, i.improvement_basis,
                    i.anomaly_score, i.best_time_secs, i.best_date, i.median_recent_secs,
                    i.trend, i.improvement_since
             FROM section_rank_inputs i
             JOIN sections s ON s.id = i.section_id
             WHERE s.disabled = 0 AND s.superseded_by IS NULL
               AND i.section_id NOT IN ({DIRTY_SECTIONS})"
    ));
    match stored {
        Ok(mut stmt) => {
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    RankInputs {
                        section_id: row.get(1)?,
                        section_name: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                        traversal_count: row.get(3)?,
                        last_date: row.get(4)?,
                        improvement_score: row.get(5)?,
                        improvement_change: row.get(6)?,
                        improvement_basis: row.get::<_, Option<i64>>(7)?.map(basis_from_i64),
                        anomaly_score: row.get(8)?,
                        best_time_secs: row.get(9)?,
                        best_date: row.get(10)?,
                        median_recent_secs: row.get(11)?,
                        trend: row.get(12)?,
                        improvement_since: row.get(13)?,
                    },
                ))
            });
            match rows {
                Ok(iter) => {
                    for (sport, inputs) in iter.filter_map(|r| r.ok()) {
                        by_sport.entry(sport).or_default().push(inputs);
                    }
                }
                Err(e) => log::error!("veloqrs: [RankedSections] Query failed: {}", e),
            }
        }
        Err(e) => log::error!("veloqrs: [RankedSections] Failed to prepare query: {}", e),
    }
    if !anything_marked(conn).unwrap_or(true) {
        return by_sport;
    }
    match dirty_section_ids(conn).and_then(|ids| try_traversals_of_sections(conn, &ids)) {
        Ok(rows) => {
            for (sport, inputs) in inputs_by_sport(rows) {
                by_sport.entry(sport).or_default().push(inputs);
            }
        }
        Err(e) => log::error!("veloqrs: [RankedSections] Query failed: {}", e),
    }
    by_sport
}

/// Traversals a ranked section carries for its card's graphic. Enough to
/// read a direction off a strip, and far short of a library of laps.
const SECTION_HISTORY_POINTS: u32 = 20;

/// The tail of each kept section's record chart, oldest first: one point
/// per outing, the best counted lap in the direction the record was set
/// in, as `record_direction_series` reads it. Only the sections a read
/// keeps are read.
fn recent_efforts(
    conn: &Connection,
    sport: &str,
    section_ids: &[&str],
) -> HashMap<String, Vec<crate::FfiSeriesPoint>> {
    section_ids
        .iter()
        .filter_map(|id| {
            let series = crate::persistence::records::record_direction_series(conn, id, sport);
            if series.is_empty() {
                return None;
            }
            let tail = crate::persistence::screens::activity_series_tail(
                series.iter(),
                SECTION_HISTORY_POINTS,
                |pass| (pass.time, pass.date as f64, Some(pass.activity_id.clone())),
            );
            Some((id.to_string(), tail))
        })
        .collect()
}

/// The activity each ranked section's best time was set in: the traversal
/// in this sport at the stored best time on the stored best date, the
/// lowest activity id when several match. The rank inputs keep the time
/// and the date and not the activity, so the match is made here, for the
/// sections a read keeps, in one statement per chunk. A section with no
/// match is absent, which a stale cache can cause, and never a guess.
/// `wanted` is (section id, best time, best date).
fn best_activities(
    conn: &Connection,
    sport: &str,
    wanted: &[(&str, f64, f64)],
) -> HashMap<String, String> {
    let mut out: HashMap<String, String> = HashMap::new();
    for chunk in wanted.chunks(200) {
        let rows = vec!["(?, ?, ?)"; chunk.len()].join(", ");
        let sql = format!(
            "WITH want(section_id, lap_time, date) AS (VALUES {rows})
                 SELECT w.section_id, sa.activity_id
                 FROM want w
                 JOIN sections s ON s.id = w.section_id
                 JOIN section_activities sa ON s.id = sa.section_id
                 JOIN activity_metrics am ON sa.activity_id = am.activity_id
                 WHERE am.sport_type = ? AND sa.excluded = 0
                   AND sa.lap_time = w.lap_time AND am.date = w.date{}
                 ORDER BY w.section_id, sa.activity_id",
            complete_traversal_clause("sa", "s")
        );
        let mut params: Vec<rusqlite::types::Value> = Vec::with_capacity(chunk.len() * 3 + 1);
        for (id, time, date) in chunk {
            params.push((*id).to_string().into());
            params.push((*time).into());
            params.push((*date as i64).into());
        }
        params.push(sport.to_string().into());
        let mut stmt = match conn.prepare(&sql) {
            Ok(s) => s,
            Err(e) => {
                log::error!("veloqrs: [RankedSections] Failed to prepare query: {}", e);
                continue;
            }
        };
        let found = stmt.query_map(rusqlite::params_from_iter(params), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        });
        match found {
            Ok(iter) => {
                for (section, activity) in iter.filter_map(|r| r.ok()) {
                    out.entry(section).or_insert(activity);
                }
            }
            Err(e) => log::error!("veloqrs: [RankedSections] Query failed: {}", e),
        }
    }
    out
}

/// The laps and best activities read for some sections of one sport.
pub(crate) struct Enrichment {
    efforts: HashMap<String, Vec<crate::FfiSeriesPoint>>,
    best_activities: HashMap<String, String>,
}

impl Enrichment {
    /// Sets the laps and the best activity on `section`, empty and absent
    /// for one that was not asked for.
    pub(crate) fn apply(
        &self,
        section_id: &str,
        recent_efforts: &mut Vec<crate::FfiSeriesPoint>,
        best_activity_id: &mut Option<String>,
    ) {
        *recent_efforts = self.efforts.get(section_id).cloned().unwrap_or_default();
        *best_activity_id = self.best_activities.get(section_id).cloned();
    }
}

/// Reads the laps and the best activity for the sections a read keeps,
/// one sport's, in a statement per chunk of sections. `wanted` is
/// (section id, best time, stored best date), a section once.
pub(crate) fn enrichment(
    conn: &Connection,
    sport: &str,
    wanted: &[(&str, f64, Option<f64>)],
) -> Enrichment {
    let ids: Vec<&str> = wanted.iter().map(|(id, _, _)| *id).collect();
    let dated: Vec<(&str, f64, f64)> = wanted
        .iter()
        .filter_map(|(id, time, date)| Some((*id, *time, (*date)?)))
        .collect();
    Enrichment {
        efforts: recent_efforts(conn, sport, &ids),
        best_activities: best_activities(conn, sport, &dated),
    }
}

/// Enriches `ranked`, one sport's sections each beside its best date.
fn enrich_sport(
    conn: &Connection,
    sport: &str,
    ranked: &mut [(crate::FfiRankedSection, Option<f64>)],
) {
    let wanted: Vec<(&str, f64, Option<f64>)> = ranked
        .iter()
        .map(|(r, date)| (r.section_id.as_str(), r.best_time_secs, *date))
        .collect();
    let found = enrichment(conn, sport, &wanted);
    for (r, _) in ranked {
        found.apply(
            &r.section_id.clone(),
            &mut r.recent_efforts,
            &mut r.best_activity_id,
        );
    }
}

/// The record traversal's stored mean power and pace: the traversal in
/// `activity_id` at the record's time, as [`best_activity`] matched it. The
/// pace is the section's length over the time, the one the section screen
/// prints, not the pass's own GPS distance. `None` when no stored traversal
/// matches.
pub(crate) fn record_effort(
    conn: &Connection,
    section_id: &str,
    activity_id: &str,
    lap_time: f64,
) -> Option<crate::persistence::fitness::stale_pr::RecordEffort> {
    conn.query_row(
        &format!(
            "SELECT sa.avg_power, sa.lap_pace, sa.direction, sa.distance_meters,
                        s.distance_meters
                 FROM sections s
                 JOIN section_activities sa ON s.id = sa.section_id
                 WHERE s.id = ?1 AND sa.activity_id = ?2 AND sa.excluded = 0
                   AND sa.lap_time = ?3{}
                 ORDER BY sa.start_index
                 LIMIT 1",
            complete_traversal_clause("sa", "s")
        ),
        rusqlite::params![section_id, activity_id, lap_time],
        |row| {
            let stored: Option<f64> = row.get(1)?;
            let direction: String = row.get(2)?;
            let pass_m: f64 = row.get(3)?;
            let section_m: f64 = row.get(4)?;
            Ok(crate::persistence::fitness::stale_pr::RecordEffort {
                avg_power: row.get(0)?,
                lap_pace: crate::persistence::sections::lap_timing::stored_or_over(
                    stored, &direction, lap_time, section_m, pass_m,
                ),
            })
        },
    )
    .ok()
}

/// One sport's inputs scored and cut to `limit`, each beside its stored
/// best date, with nothing read from the traversals. With a cutoff, only
/// the sections whose newest traversal is at least that old are scored,
/// so the engagement term is normalised over them alone.
fn score_sport(
    mut inputs: Vec<RankInputs>,
    limit: u32,
    last_traversal_at_or_before: Option<i64>,
    names: &BTreeMap<String, String>,
) -> Vec<(crate::FfiRankedSection, Option<f64>)> {
    if let Some(cutoff) = last_traversal_at_or_before {
        inputs.retain(|i| i.last_date <= cutoff);
    }
    if inputs.is_empty() {
        return Vec::new();
    }
    for i in &mut inputs {
        if let Some(name) = names.get(&i.section_id) {
            i.section_name = name.clone();
        }
    }
    inputs.sort_by(|a, b| a.section_id.cmp(&b.section_id));
    let now_secs = wall_now();
    // Ensure ln(max) > 0
    let max_traversal_count = inputs
        .iter()
        .map(|i| i.traversal_count as usize)
        .max()
        .unwrap_or(1)
        .max(2);

    let mut ranked: Vec<(crate::FfiRankedSection, &RankInputs)> = inputs
        .iter()
        .map(|i| (compose(i, max_traversal_count, now_secs, Vec::new()), i))
        .collect();
    ranked.sort_by(|a, b| {
        b.0.relevance_score
            .partial_cmp(&a.0.relevance_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    ranked.truncate(limit as usize);
    ranked.into_iter().map(|(r, i)| (r, i.best_date)).collect()
}

/// One sport's inputs scored, cut to `limit`, with the laps read for the
/// sections that stay. With a cutoff, only the sections whose newest
/// traversal is at least that old are scored, so the engagement term is
/// normalised over them alone.
fn rank_sport_with_dates(
    conn: &Connection,
    sport: &str,
    inputs: Vec<RankInputs>,
    limit: u32,
    last_traversal_at_or_before: Option<i64>,
    names: &BTreeMap<String, String>,
) -> Vec<(crate::FfiRankedSection, Option<f64>)> {
    let mut ranked = score_sport(inputs, limit, last_traversal_at_or_before, names);
    enrich_sport(conn, sport, &mut ranked);
    ranked
}

fn rank_sport(
    conn: &Connection,
    sport: &str,
    inputs: Vec<RankInputs>,
    limit: u32,
    last_traversal_at_or_before: Option<i64>,
    names: &BTreeMap<String, String>,
) -> Vec<crate::FfiRankedSection> {
    rank_sport_with_dates(
        conn,
        sport,
        inputs,
        limit,
        last_traversal_at_or_before,
        names,
    )
    .into_iter()
    .map(|(section, _)| section)
    .collect()
}

/// One sport's ranked sections, optionally only the stale ones.
pub(crate) fn ranked_sections(
    conn: &Connection,
    sport_type: &str,
    limit: u32,
    last_traversal_at_or_before: Option<i64>,
    names: &BTreeMap<String, String>,
) -> Vec<crate::FfiRankedSection> {
    let start = std::time::Instant::now();
    let inputs = read_inputs(conn).remove(sport_type).unwrap_or_default();
    let ranked = rank_sport(
        conn,
        sport_type,
        inputs,
        limit,
        last_traversal_at_or_before,
        names,
    );
    log::info!(
        "veloqrs: [RankedSections] Ranked sport_type={} in {:?} (returning top {})",
        sport_type,
        start.elapsed(),
        ranked.len()
    );
    ranked
}

/// One sport's sections whose newest traversal is at least `days` old,
/// scored and not enriched: the caller enriches what it keeps.
pub(crate) fn stale_scored_sections(
    conn: &Connection,
    sport_type: &str,
    stale_threshold_days: u32,
    names: &BTreeMap<String, String>,
) -> Vec<(crate::FfiRankedSection, Option<f64>)> {
    let cutoff = stale_cutoff(wall_now(), stale_threshold_days);
    let inputs = read_inputs(conn).remove(sport_type).unwrap_or_default();
    score_sport(inputs, u32::MAX, Some(cutoff), names)
}

/// One sport's scored sections, each beside its stored best date.
pub(crate) type ScoredSport = (String, Vec<(crate::FfiRankedSection, Option<f64>)>);

/// Every sport's sections scored and ordered, with neither laps nor best
/// activity read, each beside its stored best date. The caller cuts the
/// lists and enriches what it keeps with [`enrich_sport`].
pub(crate) fn scored_sections_by_sports(
    conn: &Connection,
    sport_types: &[String],
    names: &BTreeMap<String, String>,
) -> Vec<ScoredSport> {
    let mut by_sport = read_inputs(conn);
    sport_types
        .iter()
        .map(|sport| {
            let inputs = by_sport.remove(sport).unwrap_or_default();
            (sport.clone(), score_sport(inputs, u32::MAX, None, names))
        })
        .collect()
}

/// The ranked sections per sport, from one read of the stored inputs.
pub(crate) fn ranked_sections_by_sports(
    conn: &Connection,
    sport_types: &[String],
    limit: u32,
    names: &BTreeMap<String, String>,
) -> Vec<crate::FfiRankedSectionsBySport> {
    let start = std::time::Instant::now();
    let mut by_sport = read_inputs(conn);

    let ranked: Vec<crate::FfiRankedSectionsBySport> = sport_types
        .iter()
        .map(|sport| crate::FfiRankedSectionsBySport {
            sections: rank_sport(
                conn,
                sport,
                by_sport.remove(sport).unwrap_or_default(),
                limit,
                None,
                names,
            ),
            sport_type: sport.clone(),
        })
        .collect();

    log::info!(
        "veloqrs: [RankedSections] Ranked {} sports from one read in {:?}",
        sport_types.len(),
        start.elapsed()
    );
    ranked
}

pub(crate) fn page_trends(
    conn: &Connection,
    section_ids: &[&str],
    selected_sport: Option<&str>,
) -> HashMap<String, i8> {
    if section_ids.is_empty() {
        return HashMap::new();
    }
    let ids: std::collections::HashSet<&str> = section_ids.iter().copied().collect();
    let now = wall_now();
    let mut chosen: HashMap<String, (u32, String, i8, u32)> = HashMap::new();
    for chunk in section_ids.chunks(400) {
        let marks = crate::persistence::sql::question_marks(chunk.len());
        let sql = format!(
            "SELECT section_id, sport_type, traversal_count, last_date, trend
                 FROM section_rank_inputs WHERE section_id IN ({marks})
                   AND section_id NOT IN ({DIRTY_SECTIONS})"
        );
        if let Ok(mut stmt) = conn.prepare(&sql)
            && let Ok(rows) = stmt.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            })
        {
            for row in rows.flatten() {
                keep_page_trend(&mut chosen, row, selected_sport, now);
            }
        }
    }
    if anything_marked(conn).unwrap_or(true)
        && let Ok(rows) =
            dirty_section_ids(conn).and_then(|ids| try_traversals_of_sections(conn, &ids))
    {
        for (sport, input) in inputs_by_sport(rows) {
            if ids.contains(input.section_id.as_str()) {
                keep_page_trend(
                    &mut chosen,
                    (
                        input.section_id,
                        sport,
                        input.traversal_count,
                        input.last_date,
                        input.trend,
                    ),
                    selected_sport,
                    now,
                );
            }
        }
    }
    chosen
        .into_iter()
        .filter_map(|(id, (_, _, trend, days))| {
            super::eligible_trend(trend, days, super::SECTION_TREND_MAX_AGE_DAYS)
                .map(|trend| (id, trend))
        })
        .collect()
}

/// Keeps the sport a section is most used in, among the sports the
/// selection admits, and its trend and days since last. The eligibility
/// checks run after the choice, on that sport alone: a sport whose trend
/// is steady or stale does not hand the section to a lesser-used sport.
fn keep_page_trend(
    chosen: &mut HashMap<String, (u32, String, i8, u32)>,
    row: (String, String, u32, i64, i8),
    selected_sport: Option<&str>,
    now: i64,
) {
    let (id, sport, count, last_date, trend) = row;
    if selected_sport
        .is_some_and(|selected| !crate::sport::family_of(selected).contains(&sport.as_str()))
    {
        return;
    }
    let days = crate::calendar_days_between(last_date, now);
    let replaces = chosen.get(&id).is_none_or(|(best, best_sport, _, _)| {
        count > *best || (count == *best && sport < *best_sport)
    });
    if replaces {
        chosen.insert(id, (count, sport, trend, days));
    }
}

/// The improvement change and basis the ranking gives one section's
/// forward efforts, each a date and a lap time.
#[cfg(test)]
pub(crate) fn ranked_improvement(
    efforts: &[(i64, f64)],
) -> (Option<f64>, Option<crate::FfiImprovementBasis>) {
    let rows = efforts
        .iter()
        .enumerate()
        .map(|(i, &(activity_date, lap_time))| TraversalRow {
            section_id: "ground".to_string(),
            section_name: "ground".to_string(),
            lap_time,
            activity_date,
            direction: "same".to_string(),
            activity_id: format!("outing-{i}"),
            estimated: false,
        })
        .collect();
    score_traversals(rows, 1, &BTreeMap::new())
        .first()
        .map_or((None, None), |ranked| {
            (ranked.improvement_change, ranked.improvement_basis)
        })
}

/// The scoring over traversals already in memory, with no stored inputs:
/// the reference the stored path is tested against.
#[cfg(test)]
pub(super) fn score_traversals(
    rows: Vec<TraversalRow>,
    limit: u32,
    names: &BTreeMap<String, String>,
) -> Vec<crate::FfiRankedSection> {
    score_traversals_with(rows, limit, names, |_| None)
}

/// `score_traversals` with each section's chart tail taken from the stored
/// record series, the way a read does, rather than from every traversal.
#[cfg(test)]
pub(super) fn score_traversals_charting_the_record(
    conn: &Connection,
    sport: &str,
    rows: Vec<TraversalRow>,
    limit: u32,
    names: &BTreeMap<String, String>,
) -> Vec<crate::FfiRankedSection> {
    score_traversals_with(rows, limit, names, |id| {
        Some(
            recent_efforts(conn, sport, &[id])
                .remove(id)
                .unwrap_or_default(),
        )
    })
}

#[cfg(test)]
fn score_traversals_with(
    rows: Vec<TraversalRow>,
    limit: u32,
    names: &BTreeMap<String, String>,
    record_tail: impl Fn(&str) -> Option<Vec<crate::FfiSeriesPoint>>,
) -> Vec<crate::FfiRankedSection> {
    let mut rows = rows;
    for row in &mut rows {
        if let Some(name) = names.get(&row.section_id) {
            row.section_name = name.clone();
        }
    }
    let mut by_section: BTreeMap<String, Vec<&TraversalRow>> = BTreeMap::new();
    for row in &rows {
        by_section
            .entry(row.section_id.clone())
            .or_default()
            .push(row);
    }
    let inputs: Vec<RankInputs> = by_section.values().map(|g| inputs_of(g)).collect();
    let max_traversal_count = inputs
        .iter()
        .map(|i| i.traversal_count as usize)
        .max()
        .unwrap_or(1)
        .max(2);
    let now_secs = wall_now();
    let mut ranked: Vec<crate::FfiRankedSection> = inputs
        .iter()
        .map(|i| {
            let rows = &by_section[&i.section_id];
            let efforts = record_tail(&i.section_id).unwrap_or_else(|| {
                crate::persistence::screens::activity_series_tail(
                    rows.iter(),
                    SECTION_HISTORY_POINTS,
                    |r| {
                        (
                            r.lap_time,
                            r.activity_date as f64,
                            Some(r.activity_id.clone()),
                        )
                    },
                )
            });
            let mut section = compose(i, max_traversal_count, now_secs, efforts);
            section.best_activity_id = i.best_date.and_then(|date| {
                rows.iter()
                    .filter(|r| r.lap_time == i.best_time_secs && r.activity_date as f64 == date)
                    .map(|r| r.activity_id.clone())
                    .min()
            });
            section
        })
        .collect();
    ranked.sort_by(|a, b| {
        b.relevance_score
            .partial_cmp(&a.relevance_score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    ranked.truncate(limit as usize);
    ranked
}
