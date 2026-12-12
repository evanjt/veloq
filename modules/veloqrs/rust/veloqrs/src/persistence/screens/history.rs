//! Screen reads for the history family.

use super::pooled;

/// Most sections each feature's walk reads in full, busiest first. A full
/// performance read is paid per section, so each walk is capped there.
pub(super) const EXAMPLE_SCAN_LIMIT: usize = 20;

/// The first busy section where each experimental feature shows something:
/// an efficiency trend, and a wellness correlation. The page links to these
/// and says so when a feature has none.
///
/// The full read stays the judge of whether a section shows a feature. Each
/// feature walks only the sections a cheap query says it can pass for, so a
/// library with no wellness rows reads nothing for the correlation, and a
/// section both features want is read once.
pub fn experimental_examples(conn: &rusqlite::Connection) -> crate::FfiExperimentalExamples {
    experimental_examples_with(conn, |section_id| {
        pooled::section_detail_performance(
            conn,
            section_id,
            0,
            None,
            None,
            crate::persistence::sections::lap_curves::pooled::CurveRead::Held,
        )
    })
}

/// The examples scan with its full section read supplied, so a test can count
/// the reads a library costs.
pub(super) fn experimental_examples_with(
    conn: &rusqlite::Connection,
    mut read: impl FnMut(&str) -> crate::FfiSectionPerformanceData,
) -> crate::FfiExperimentalExamples {
    let trend = efficiency_trend_candidates(conn);
    let correlation = correlation_candidates(conn);

    // Both walks in one busiest-first order, so each section is read at most
    // once and a section is read only for a feature still waiting on it.
    let mut scan: Vec<(i64, String)> = trend.iter().chain(&correlation).cloned().collect();
    scan.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    scan.dedup_by(|a, b| a.1 == b.1);
    let listed = |list: &[(i64, String)], id: &str| list.iter().any(|(_, c)| c == id);

    let mut examples = crate::FfiExperimentalExamples::default();
    for (_, section_id) in &scan {
        let want_trend =
            examples.efficiency_trend_section_id.is_none() && listed(&trend, section_id);
        let want_correlation =
            examples.section_correlation_section_id.is_none() && listed(&correlation, section_id);
        if !want_trend && !want_correlation {
            continue;
        }
        let detail = read(section_id);
        if want_trend && detail.efficiency_trend.is_some() {
            examples.efficiency_trend_section_id = Some(section_id.clone());
        }
        if want_correlation && !detail.correlations.is_empty() {
            examples.section_correlation_section_id = Some(section_id.clone());
        }
        if examples.efficiency_trend_section_id.is_some()
            && examples.section_correlation_section_id.is_some()
        {
            break;
        }
    }
    examples
}

/// The busiest visible sections whose id the `holding` query selects, as
/// (visit count, id), at most [`EXAMPLE_SCAN_LIMIT`].
pub(super) fn example_candidates(conn: &rusqlite::Connection, holding: &str) -> Vec<(i64, String)> {
    conn.prepare(&format!(
        "SELECT visit_count, id FROM sections
         WHERE {} AND id IN ({holding})
         ORDER BY visit_count DESC, id LIMIT ?1",
        crate::persistence::PersistentEngine::VISIBLE_FILTER
    ))
    .and_then(|mut stmt| {
        stmt.query_map([EXAMPLE_SCAN_LIMIT as i64], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?
        .collect()
    })
    .unwrap_or_default()
}

/// The sections that can show an efficiency trend: at least as many included,
/// timed, heart-rate traversals as the trend's own minimum, counted over every
/// sport. The trend reads one sport and its latest direction, so this is never
/// stricter than the judge.
pub(super) fn efficiency_trend_candidates(conn: &rusqlite::Connection) -> Vec<(i64, String)> {
    let efforts = crate::persistence::fitness::derivations::pooled::efficiency_effort_clause();
    example_candidates(
        conn,
        &format!(
            "SELECT sa.section_id
             FROM section_activities sa
             JOIN activity_metrics am ON am.activity_id = sa.activity_id
             LEFT JOIN sections s ON s.id = sa.section_id
             WHERE TRUE{efforts}
             GROUP BY sa.section_id
             HAVING COUNT(*) >= {}",
            crate::persistence::fitness::derivations::MIN_EFFICIENCY_EFFORTS
        ),
    )
}

/// The sections that can show a correlation: an included traversal on a day
/// with a wellness row. The day is the UTC calendar date the correlation reads
/// (`correlations::local_day`). One matching day is enough for the judge to
/// name a section, even when it counts fewer than `MIN_PAIRS` pairs and so
/// reports too few, so the gate asks only for one.
pub(super) fn correlation_candidates(conn: &rusqlite::Connection) -> Vec<(i64, String)> {
    let any_wellness: bool = conn
        .query_row("SELECT EXISTS (SELECT 1 FROM wellness)", [], |row| {
            row.get(0)
        })
        .unwrap_or(false);
    if !any_wellness {
        return Vec::new();
    }
    example_candidates(
        conn,
        "SELECT sa.section_id
         FROM section_activities sa
         JOIN activity_metrics am ON am.activity_id = sa.activity_id
         JOIN wellness w ON w.date = date(am.date, 'unixepoch')
         WHERE sa.excluded = 0",
    )
}

/// How many activities widening the library's start from `from` to `to`
/// (both `YYYY-MM-DD`, `to` excluded) would download.
///
/// The census lists every activity the remote history holds with its start
/// date, so the answer is the listed activities inside the range that the
/// library does not hold, at day resolution. A library with no census yet
/// only has per-year counts, which are prorated by the days of each year the
/// range covers and reported as approximate. Nothing known reads as zero.
pub fn history_range_estimate(
    conn: &rusqlite::Connection,
    from: &str,
    to: &str,
) -> Result<crate::FfiHistoryRangeEstimate, crate::objects::error::VeloqError> {
    history_range_estimate_under(
        conn,
        from,
        to,
        crate::governor::backfill_allowance_now(),
        crate::governor::backfill_day_today(),
    )
}

/// The range estimate under an explicit allowance and today's share and draw,
/// so its day count is the one the jobs screen counts with.
pub(crate) fn history_range_estimate_under(
    conn: &rusqlite::Connection,
    from: &str,
    to: &str,
    allowance: crate::governor::Allowance,
    today: (Option<u32>, u32),
) -> Result<crate::FfiHistoryRangeEstimate, crate::objects::error::VeloqError> {
    let mut estimate = range_count(conn, from, to)?;
    let left_today = crate::governor::share_left(today.0, today.1).unwrap_or_default();
    estimate.days = crate::governor::days_to_draw(u64::from(estimate.count), allowance, left_today);
    Ok(estimate)
}

pub(super) fn range_count(
    conn: &rusqlite::Connection,
    from: &str,
    to: &str,
) -> Result<crate::FfiHistoryRangeEstimate, crate::objects::error::VeloqError> {
    use crate::objects::error::VeloqError;
    let database = |error: rusqlite::Error| VeloqError::database(error.to_string());
    let missing: i64 = conn
        .query_row(
            "SELECT COUNT(DISTINCT CASE WHEN NOT EXISTS (
                        SELECT 1 FROM activities a
                         WHERE a.id = c.intervals_id OR a.intervals_id = c.intervals_id)
                        THEN c.intervals_id END)
               FROM activity_census c
              WHERE substr(c.start_date_local, 1, 10) >= ?1
                AND substr(c.start_date_local, 1, 10) < ?2",
            rusqlite::params![from, to],
            |row| row.get(0),
        )
        .map_err(database)?;
    let census_held: i64 = conn
        .query_row("SELECT COUNT(*) FROM activity_census", [], |row| row.get(0))
        .map_err(database)?;
    if census_held > 0 {
        return Ok(crate::FfiHistoryRangeEstimate {
            count: missing as u32,
            approximate: false,
            days: None,
        });
    }
    let parse = |date: &str| chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok();
    let (Some(from), Some(to)) = (parse(from), parse(to)) else {
        return Ok(crate::FfiHistoryRangeEstimate {
            count: 0,
            approximate: true,
            days: None,
        });
    };
    let mut total = 0.0;
    for crate::FfiYearCount { year, count } in activity_year_counts(conn)? {
        let (Some(start), Some(end)) = (
            chrono::NaiveDate::from_ymd_opt(year as i32, 1, 1),
            chrono::NaiveDate::from_ymd_opt(year as i32 + 1, 1, 1),
        ) else {
            continue;
        };
        let overlap = (end.min(to) - start.max(from)).num_days().max(0);
        total += f64::from(count) * overlap as f64 / (end - start).num_days() as f64;
    }
    Ok(crate::FfiHistoryRangeEstimate {
        count: total.round() as u32,
        approximate: true,
        days: None,
    })
}

pub(super) fn activity_year_counts(
    conn: &rusqlite::Connection,
) -> Result<Vec<crate::FfiYearCount>, crate::objects::error::VeloqError> {
    let stored = crate::persistence::settings::setting_from(
        conn,
        crate::objects::sync::ACTIVITY_YEAR_COUNTS_KEY,
    )
    .map_err(|error| crate::objects::error::VeloqError::database(error.to_string()))?;
    let Some(stored) = stored else {
        return Ok(Vec::new());
    };
    let Ok(counts) = serde_json::from_str::<std::collections::BTreeMap<String, u32>>(&stored)
    else {
        return Ok(Vec::new());
    };
    Ok(counts
        .into_iter()
        .filter_map(|(year, count)| {
            year.parse()
                .ok()
                .map(|year| crate::FfiYearCount { year, count })
        })
        .collect())
}
